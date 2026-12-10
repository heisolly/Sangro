import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";

const MAX_KOBO = 9_223_372_036_854_775_807n;

export type WalletMutation = {
  userId: string;
  type: "CREDIT" | "DEBIT";
  reason:
    | "CHECKOUT_PAYMENT"
    | "REFUND"
    | "CANCELLED_ORDER"
    | "PROMO"
    | "ADMIN_ADJUSTMENT";
  amountKobo: bigint;
  reference: string;
  orderGroupId: string | null;
  orderId: string | null;
  adminUserId: string | null;
  note: string | null;
};

export type WalletEntryView = {
  id: string;
  userId: string;
  type: WalletMutation["type"];
  reason: WalletMutation["reason"];
  amountKobo: string;
  balanceAfterKobo: string;
  reference: string;
  orderGroupId: string | null;
  orderId: string | null;
  adminUserId: string | null;
  note: string | null;
  createdAt: string;
};

export type WalletBalanceView = {
  balanceKobo: string;
  updatedAt: string | null;
};

export interface WalletLedgerRepository {
  getBalance(userId: string): Promise<WalletBalanceView>;
  postEntry(input: WalletMutation): Promise<WalletEntryView>;
}

type WalletEntryRecord = {
  id: string;
  type: WalletMutation["type"];
  reason: WalletMutation["reason"];
  amountKobo: bigint;
  balanceAfterKobo: bigint;
  reference: string;
  orderGroupId: string | null;
  orderId: string | null;
  adminUserId: string | null;
  note: string | null;
  createdAt: Date;
  wallet: { userId: string };
};

function isPrismaError(
  error: unknown,
  code: string,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Error && "code" in error && error.code === code;
}

function toEntryView(entry: WalletEntryRecord): WalletEntryView {
  return {
    id: entry.id,
    userId: entry.wallet.userId,
    type: entry.type,
    reason: entry.reason,
    amountKobo: entry.amountKobo.toString(),
    balanceAfterKobo: entry.balanceAfterKobo.toString(),
    reference: entry.reference,
    orderGroupId: entry.orderGroupId,
    orderId: entry.orderId,
    adminUserId: entry.adminUserId,
    note: entry.note,
    createdAt: entry.createdAt.toISOString(),
  };
}

function matchesMutation(
  entry: WalletEntryRecord,
  input: WalletMutation,
): boolean {
  return (
    entry.wallet.userId === input.userId &&
    entry.type === input.type &&
    entry.reason === input.reason &&
    entry.amountKobo === input.amountKobo &&
    entry.orderGroupId === input.orderGroupId &&
    entry.orderId === input.orderId &&
    entry.adminUserId === input.adminUserId &&
    entry.note === input.note
  );
}

export class PrismaWalletLedgerRepository implements WalletLedgerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async reserveForCheckoutInTransaction(
    transaction: Prisma.TransactionClient,
    input: { userId: string; orderGroupId: string; amountKobo: bigint },
  ): Promise<void> {
    if (input.amountKobo <= 0n) return;

    const existing = await transaction.walletReservation.findUnique({
      where: { orderGroupId: input.orderGroupId },
    });
    if (existing) {
      if (
        existing.userId !== input.userId ||
        existing.amountKobo !== input.amountKobo
      ) {
        throw new AppError(
          409,
          "WALLET_RESERVATION_CONFLICT",
          "Wallet funds for this checkout are no longer available",
        );
      }
      if (existing.status !== "RELEASED") return;
    }

    const wallet = await transaction.wallet.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId },
      update: {},
      select: { id: true, balanceKobo: true },
    });
    await this.lockWallet(transaction, wallet.id);
    const currentWallet = await transaction.wallet.findUniqueOrThrow({
      where: { id: wallet.id },
      select: { balanceKobo: true },
    });
    const activeReservations = await transaction.walletReservation.aggregate({
      where: { userId: input.userId, status: "ACTIVE" },
      _sum: { amountKobo: true },
    });
    const availableKobo =
      currentWallet.balanceKobo - (activeReservations._sum.amountKobo ?? 0n);
    if (availableKobo < input.amountKobo) {
      throw new AppError(
        409,
        "INSUFFICIENT_WALLET_BALANCE",
        "Wallet balance is insufficient for the requested checkout amount",
      );
    }
    if (existing) {
      await transaction.walletReservation.update({
        where: { id: existing.id, status: "RELEASED" },
        data: { status: "ACTIVE" },
      });
    } else {
      await transaction.walletReservation.create({
        data: {
          userId: input.userId,
          orderGroupId: input.orderGroupId,
          amountKobo: input.amountKobo,
        },
      });
    }
  }

  async consumeCheckoutReservationInTransaction(
    transaction: Prisma.TransactionClient,
    input: { userId: string; orderGroupId: string; amountKobo: bigint },
  ): Promise<void> {
    if (input.amountKobo <= 0n) return;
    const wallet = await transaction.wallet.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId },
      update: {},
      select: { id: true },
    });
    await this.lockWallet(transaction, wallet.id);
    const reservation = await transaction.walletReservation.findUnique({
      where: { orderGroupId: input.orderGroupId },
    });
    if (
      !reservation ||
      reservation.userId !== input.userId ||
      reservation.amountKobo !== input.amountKobo ||
      reservation.status === "RELEASED"
    ) {
      throw new AppError(
        409,
        "WALLET_RESERVATION_MISSING",
        "Wallet funds for this checkout are not reserved",
      );
    }
    if (reservation.status === "ACTIVE") {
      await transaction.walletReservation.update({
        where: { id: reservation.id },
        data: { status: "CONSUMED" },
      });
    }
    await this.postEntryInTransaction(transaction, {
      userId: input.userId,
      type: "DEBIT",
      reason: "CHECKOUT_PAYMENT",
      amountKobo: input.amountKobo,
      reference: `checkout:${input.orderGroupId}:wallet`,
      orderGroupId: input.orderGroupId,
      orderId: null,
      adminUserId: null,
      note: null,
    });
  }

  async releaseCheckoutReservationInTransaction(
    transaction: Prisma.TransactionClient,
    input: { userId: string; orderGroupId: string },
  ): Promise<void> {
    const reservation = await transaction.walletReservation.findUnique({
      where: { orderGroupId: input.orderGroupId },
      select: { id: true, userId: true, status: true },
    });
    if (
      !reservation ||
      reservation.userId !== input.userId ||
      reservation.status !== "ACTIVE"
    ) {
      return;
    }
    const wallet = await transaction.wallet.findUnique({
      where: { userId: input.userId },
      select: { id: true },
    });
    if (!wallet) {
      throw new AppError(
        500,
        "WALLET_MISSING",
        "Wallet for an active reservation is missing",
      );
    }
    await this.lockWallet(transaction, wallet.id);
    await transaction.walletReservation.updateMany({
      where: { id: reservation.id, status: "ACTIVE" },
      data: { status: "RELEASED" },
    });
  }

  async getBalance(userId: string): Promise<WalletBalanceView> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { balanceKobo: true, updatedAt: true },
    });
    return {
      balanceKobo: wallet?.balanceKobo.toString() ?? "0",
      updatedAt: wallet?.updatedAt.toISOString() ?? null,
    };
  }

  async postEntry(input: WalletMutation): Promise<WalletEntryView> {
    try {
      return await this.prisma.$transaction((transaction) =>
        this.postEntryInTransaction(transaction, input),
      );
    } catch (error) {
      if (!isPrismaError(error, "P2002")) throw error;

      const existing = await this.prisma.walletEntry.findUnique({
        where: { reference: input.reference },
        include: { wallet: { select: { userId: true } } },
      });
      if (!existing || !matchesMutation(existing, input)) {
        throw this.referenceConflict();
      }
      return toEntryView(existing);
    }
  }

  async postEntryInTransaction(
    transaction: Prisma.TransactionClient,
    input: WalletMutation,
  ): Promise<WalletEntryView> {
    const existing = await this.findByReference(transaction, input.reference);
    if (existing) {
      if (!matchesMutation(existing, input)) {
        throw this.referenceConflict();
      }
      return toEntryView(existing);
    }
    if (
      input.reason === "ADMIN_ADJUSTMENT" &&
      (!input.adminUserId || !input.note?.trim())
    ) {
      throw new AppError(
        400,
        "INVALID_ADMIN_ADJUSTMENT",
        "Admin wallet adjustments require an actor and audit reason",
      );
    }

    const user = await transaction.user.findUnique({
      where: { id: input.userId },
      select: { id: true },
    });
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "Wallet user not found");
    }

    const wallet = await transaction.wallet.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId },
      update: {},
      select: { id: true },
    });
    const balanceAfterKobo = await this.applyBalanceMutation(
      transaction,
      wallet.id,
      input,
    );

    const entry = await transaction.walletEntry.create({
      data: {
        walletId: wallet.id,
        orderGroupId: input.orderGroupId,
        orderId: input.orderId,
        adminUserId: input.adminUserId,
        type: input.type,
        reason: input.reason,
        amountKobo: input.amountKobo,
        balanceAfterKobo,
        reference: input.reference,
        note: input.note,
      },
      include: { wallet: { select: { userId: true } } },
    });
    if (
      input.reason === "ADMIN_ADJUSTMENT" &&
      input.adminUserId &&
      input.note
    ) {
      const balanceBeforeKobo =
        input.type === "CREDIT"
          ? balanceAfterKobo - input.amountKobo
          : balanceAfterKobo + input.amountKobo;
      await transaction.adminAuditLog.create({
        data: {
          actorUserId: input.adminUserId,
          action: `WALLET_ADMIN_ADJUSTMENT_${input.type}`,
          entityType: "Wallet",
          entityId: input.userId,
          reason: input.note,
          before: { balanceKobo: balanceBeforeKobo.toString() },
          after: {
            balanceKobo: balanceAfterKobo.toString(),
            amountKobo: input.amountKobo.toString(),
            direction: input.type,
            reference: input.reference,
          },
        },
      });
    }
    return toEntryView(entry);
  }

  private async findByReference(
    transaction: Prisma.TransactionClient,
    reference: string,
  ): Promise<WalletEntryRecord | null> {
    return transaction.walletEntry.findUnique({
      where: { reference },
      include: { wallet: { select: { userId: true } } },
    });
  }

  private async applyBalanceMutation(
    transaction: Prisma.TransactionClient,
    walletId: string,
    input: WalletMutation,
  ): Promise<bigint> {
    if (input.type === "CREDIT") {
      const rows = await transaction.$queryRaw<
        { balanceKobo: bigint }[]
      >`UPDATE "Wallet"
        SET "balanceKobo" = "balanceKobo" + ${input.amountKobo},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${walletId}::uuid
          AND "balanceKobo" <= ${MAX_KOBO - input.amountKobo}
        RETURNING "balanceKobo"`;
      if (rows[0]) return rows[0].balanceKobo;
      throw new AppError(
        409,
        "WALLET_BALANCE_LIMIT",
        "This credit would exceed the supported wallet balance",
      );
    }

    await this.lockWallet(transaction, walletId);
    const wallet = await transaction.wallet.findUniqueOrThrow({
      where: { id: walletId },
      select: { balanceKobo: true },
    });
    const activeReservations = await transaction.walletReservation.aggregate({
      where: { userId: input.userId, status: "ACTIVE" },
      _sum: { amountKobo: true },
    });
    const availableKobo =
      wallet.balanceKobo - (activeReservations._sum.amountKobo ?? 0n);
    if (availableKobo < input.amountKobo) {
      throw new AppError(
        409,
        "INSUFFICIENT_WALLET_BALANCE",
        "Wallet balance is insufficient for this debit",
      );
    }
    const rows = await transaction.$queryRaw<
      { balanceKobo: bigint }[]
    >`UPDATE "Wallet"
      SET "balanceKobo" = "balanceKobo" - ${input.amountKobo},
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${walletId}::uuid
        AND "balanceKobo" >= ${input.amountKobo}
      RETURNING "balanceKobo"`;
    if (!rows[0]) {
      throw new AppError(
        409,
        "INSUFFICIENT_WALLET_BALANCE",
        "Wallet balance is insufficient for this debit",
      );
    }
    return rows[0].balanceKobo;
  }

  private async lockWallet(
    transaction: Prisma.TransactionClient,
    walletId: string,
  ): Promise<void> {
    await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Wallet" WHERE "id" = ${walletId}::uuid FOR UPDATE
    `;
  }

  private referenceConflict(): AppError {
    return new AppError(
      409,
      "WALLET_REFERENCE_CONFLICT",
      "This wallet reference was already used for a different operation",
    );
  }
}
