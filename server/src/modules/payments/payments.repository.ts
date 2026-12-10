import { createHash, randomUUID } from "node:crypto";
import type {
  Currency,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";
import { cancelPendingOrderGroupInTransaction } from "../orders/orders.repository";
import { assertOrderTransition } from "../orders/order-state";
import type { PrismaInventoryRepository } from "../inventory/inventory.repository";
import type { PrismaWalletLedgerRepository } from "../wallet/wallet.repository";
import type { VerifiedPaymentTransaction } from "./payment-provider";

type PaymentRecord = Prisma.PaymentGetPayload<{
  include: { refunds: { orderBy: { createdAt: "desc" }; take: 1 } };
}>;

export type PaymentView = {
  id: string;
  orderGroupId: string;
  reference: string;
  status: PaymentStatus;
  method: PaymentMethod;
  amountKobo: string;
  currency: Currency;
  authorizationUrl: string | null;
  refundStatus: "PENDING" | "SUCCESS" | "FAILED" | null;
};

export type PaymentPreparation =
  | { kind: "paid"; orderGroupId: string }
  | {
      kind: "payment";
      payment: PaymentView;
      email: string;
    };

export type PaymentConfirmation = {
  payment: PaymentView;
  refund: {
    id: string;
    reference: string;
    amountKobo: bigint;
    providerReference: string | null;
    status: "PENDING" | "SUCCESS" | "FAILED";
  } | null;
};

export type PendingRefund = {
  id: string;
  reference: string;
  amountKobo: bigint;
  paymentReference: string;
};

function isPrismaError(
  error: unknown,
  code: string,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Error && "code" in error && error.code === code;
}

function idempotencyHash(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function authorizationUrl(value: Prisma.JsonValue | null): string | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "authorizationUrl" in value &&
    typeof value.authorizationUrl === "string"
  ) {
    return value.authorizationUrl;
  }
  return null;
}

function capturedAmountKobo(
  payload: Prisma.JsonValue | null,
  expectedAmountKobo: bigint,
): bigint {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "amountKobo" in payload &&
    typeof payload.amountKobo === "string" &&
    /^[1-9]\d*$/.test(payload.amountKobo)
  ) {
    return BigInt(payload.amountKobo);
  }
  return expectedAmountKobo;
}

function toPaymentView(payment: PaymentRecord): PaymentView {
  return {
    id: payment.id,
    orderGroupId: payment.orderGroupId,
    reference: payment.providerReference,
    status: payment.status,
    method: payment.method,
    amountKobo: payment.amountKobo.toString(),
    currency: payment.currency,
    authorizationUrl: authorizationUrl(payment.rawProviderPayload),
    refundStatus: payment.refunds[0]?.status ?? null,
  };
}

export class PrismaPaymentsRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly wallet: PrismaWalletLedgerRepository,
    private readonly inventory: PrismaInventoryRepository,
  ) {}

  async preparePayment(
    userId: string,
    orderGroupId: string,
    idempotencyKey: string,
    provider: PaymentProvider,
    providerConfigured: boolean,
  ): Promise<PaymentPreparation> {
    const keyHash = idempotencyHash(idempotencyKey);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const ownedGroup = await transaction.orderGroup.findFirst({
          where: { id: orderGroupId, buyerId: userId },
          select: { id: true },
        });
        if (!ownedGroup) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        await transaction.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "OrderGroup"
          WHERE "id" = ${orderGroupId}::uuid
          FOR UPDATE
        `;

        const group = await transaction.orderGroup.findFirst({
          where: { id: orderGroupId, buyerId: userId },
          include: { buyer: { select: { email: true } } },
        });
        if (!group) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        const existing = await transaction.payment.findUnique({
          where: {
            userId_idempotencyKey: {
              userId,
              idempotencyKey: keyHash,
            },
          },
          include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
        });
        if (existing) {
          if (
            existing.orderGroupId !== group.id ||
            existing.amountKobo !== group.cardAmountKobo ||
            existing.provider !== provider
          ) {
            throw new AppError(
              409,
              "PAYMENT_IDEMPOTENCY_CONFLICT",
              "This idempotency key was already used for a different payment",
            );
          }
          if (
            existing.status === "INITIATED" &&
            (group.status !== "PENDING_PAYMENT" ||
              (group.expiresAt !== null && group.expiresAt <= new Date()))
          ) {
            throw new AppError(
              409,
              "PAYMENT_WINDOW_EXPIRED",
              "The payment window for this order has expired",
            );
          }
          return {
            kind: "payment",
            payment: toPaymentView(existing),
            email: group.buyer.email,
          };
        }

        if (group.status === "PAID") {
          return { kind: "paid", orderGroupId: group.id };
        }
        if (group.status !== "PENDING_PAYMENT") {
          throw new AppError(
            409,
            "ORDER_NOT_PAYABLE",
            "This order is no longer awaiting payment",
          );
        }
        if (group.expiresAt && group.expiresAt <= new Date()) {
          throw new AppError(
            409,
            "PAYMENT_WINDOW_EXPIRED",
            "The payment window for this order has expired",
          );
        }

        if (group.cardAmountKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new AppError(
            400,
            "PAYMENT_AMOUNT_UNSUPPORTED",
            "Payment amount is outside the provider's supported range",
          );
        }

        if (group.cardAmountKobo === 0n) {
          await this.wallet.reserveForCheckoutInTransaction(transaction, {
            userId,
            orderGroupId: group.id,
            amountKobo: group.walletAmountKobo,
          });
          await this.wallet.consumeCheckoutReservationInTransaction(
            transaction,
            {
              userId,
              orderGroupId: group.id,
              amountKobo: group.walletAmountKobo,
            },
          );
          await this.markOrderGroupPaid(transaction, group.id);
          return { kind: "paid", orderGroupId: group.id };
        }

        if (!providerConfigured) {
          throw new AppError(
            503,
            "PAYMENTS_UNAVAILABLE",
            "Payment processing is not configured",
          );
        }

        const pendingPayment = await transaction.payment.findFirst({
          where: { orderGroupId: group.id, status: "INITIATED" },
          include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
        });
        if (pendingPayment) {
          throw new AppError(
            409,
            "PAYMENT_ALREADY_INITIATED",
            "A payment is already in progress for this order",
          );
        }

        await this.wallet.reserveForCheckoutInTransaction(transaction, {
          userId,
          orderGroupId: group.id,
          amountKobo: group.walletAmountKobo,
        });
        const payment = await transaction.payment.create({
          data: {
            orderGroupId: group.id,
            userId,
            provider,
            method: group.walletAmountKobo > 0n ? "SPLIT" : "CARD",
            providerReference: `sangro_${randomUUID().replace(/-/g, "")}`,
            idempotencyKey: keyHash,
            amountKobo: group.cardAmountKobo,
            currency: group.currency,
          },
          include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
        });
        return {
          kind: "payment",
          payment: toPaymentView(payment),
          email: group.buyer.email,
        };
      });
    } catch (error) {
      if (!isPrismaError(error, "P2002")) throw error;
      const existing = await this.prisma.payment.findUnique({
        where: {
          userId_idempotencyKey: { userId, idempotencyKey: keyHash },
        },
        include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      if (
        !existing ||
        existing.orderGroupId !== orderGroupId ||
        existing.provider !== provider
      ) {
        throw new AppError(
          409,
          "PAYMENT_IDEMPOTENCY_CONFLICT",
          "This idempotency key was already used for a different payment",
        );
      }
      const buyer = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true },
      });
      return {
        kind: "payment",
        payment: toPaymentView(existing),
        email: buyer.email,
      };
    }
  }

  async saveAuthorizationUrl(
    paymentId: string,
    url: string,
  ): Promise<PaymentView> {
    await this.prisma.payment.updateMany({
      where: { id: paymentId, status: "INITIATED" },
      data: { rawProviderPayload: { authorizationUrl: url } },
    });
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    return toPaymentView(payment);
  }

  async getOwnedPaymentReference(
    userId: string,
    reference: string,
    provider: PaymentProvider,
  ): Promise<string> {
    const payment = await this.prisma.payment.findFirst({
      where: { userId, providerReference: reference, provider },
      select: { providerReference: true },
    });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    return payment.providerReference;
  }

  async recordProviderResult(
    userId: string | null,
    result: VerifiedPaymentTransaction,
    provider: PaymentProvider,
  ): Promise<PaymentConfirmation | null> {
    const knownPayment = await this.prisma.payment.findFirst({
      where: {
        providerReference: result.reference,
        provider,
        ...(userId ? { userId } : {}),
      },
      select: { id: true, orderGroupId: true },
    });
    if (!knownPayment) {
      if (userId === null) return null;
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }

    if (result.status !== "success") {
      if (!["failed", "abandoned", "reversed"].includes(result.status)) {
        return this.getPaymentConfirmation(knownPayment.id);
      }
      await this.prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "OrderGroup"
          WHERE "id" = ${knownPayment.orderGroupId}::uuid
          FOR UPDATE
        `;
        await transaction.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Payment" WHERE "id" = ${knownPayment.id}::uuid FOR UPDATE
        `;
        const payment = await transaction.payment.findUniqueOrThrow({
          where: { id: knownPayment.id },
          select: { status: true, orderGroupId: true },
        });
        if (payment.status !== "INITIATED") return;
        await transaction.payment.update({
          where: { id: knownPayment.id },
          data: {
            status: "FAILED",
            rawProviderPayload: {
              providerStatus: result.status,
              amountKobo: result.amountKobo.toString(),
              currency: result.currency,
            },
          },
        });
      });
      return this.getPaymentConfirmation(knownPayment.id);
    }

    return this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OrderGroup"
        WHERE "id" = ${knownPayment.orderGroupId}::uuid
        FOR UPDATE
      `;
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Payment" WHERE "id" = ${knownPayment.id}::uuid FOR UPDATE
      `;
      const payment = await transaction.payment.findUnique({
        where: { id: knownPayment.id },
        include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      if (!payment) {
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
      }
      if (payment.status === "SUCCESS" || payment.status === "REFUNDED") {
        return {
          payment: toPaymentView(payment),
          refund: payment.refunds[0]
            ? {
                id: payment.refunds[0].id,
                reference: payment.refunds[0].reference,
                amountKobo: payment.refunds[0].amountKobo,
                providerReference: payment.refunds[0].providerReference,
                status: payment.refunds[0].status,
              }
            : null,
        };
      }

      const amountMatches = result.amountKobo === payment.amountKobo;
      const currencyMatches = result.currency === payment.currency;
      const group = await transaction.orderGroup.findUniqueOrThrow({
        where: { id: payment.orderGroupId },
        select: { id: true, status: true, expiresAt: true },
      });
      const expired = group.expiresAt !== null && group.expiresAt <= new Date();
      const payable = group.status === "PENDING_PAYMENT" && !expired;

      if (payable && amountMatches && currencyMatches) {
        const groupDetails = await transaction.orderGroup.findUniqueOrThrow({
          where: { id: group.id },
          select: { buyerId: true, walletAmountKobo: true },
        });
        await this.wallet.consumeCheckoutReservationInTransaction(transaction, {
          userId: groupDetails.buyerId,
          orderGroupId: group.id,
          amountKobo: groupDetails.walletAmountKobo,
        });
        await transaction.payment.update({
          where: { id: payment.id },
          data: {
            status: "SUCCESS",
            confirmedAt: result.paidAt ? new Date(result.paidAt) : new Date(),
            rawProviderPayload: {
              authorizationUrl: authorizationUrl(payment.rawProviderPayload),
              providerStatus: result.status,
              amountKobo: result.amountKobo.toString(),
              currency: result.currency,
              paidAt: result.paidAt,
            },
          },
        });
        await this.markOrderGroupPaid(transaction, group.id);
        const updated = await transaction.payment.findUniqueOrThrow({
          where: { id: payment.id },
          include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
        });
        return { payment: toPaymentView(updated), refund: null };
      }

      await transaction.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCESS",
          confirmedAt: result.paidAt ? new Date(result.paidAt) : new Date(),
          rawProviderPayload: {
            authorizationUrl: authorizationUrl(payment.rawProviderPayload),
            providerStatus: result.status,
            amountKobo: result.amountKobo.toString(),
            currency: result.currency,
            paidAt: result.paidAt,
          },
        },
      });
      if (group.status === "PENDING_PAYMENT") {
        const cancellationReason = !amountMatches
          ? "Payment amount did not match the order; order cancelled"
          : !currencyMatches
            ? "Payment currency did not match the order; order cancelled"
            : expired
              ? "Payment arrived after the order expired"
              : "Order was no longer payable when payment was confirmed";
        await cancelPendingOrderGroupInTransaction(
          transaction,
          this.inventory,
          this.wallet,
          {
            orderGroupId: group.id,
            reason: cancellationReason,
            referencePrefix: "payment-cancel",
          },
        );
      }
      const refund = await transaction.refund.upsert({
        where: { reference: `payment-refund:${payment.id}` },
        create: {
          paymentId: payment.id,
          reference: `payment-refund:${payment.id}`,
          amountKobo: result.amountKobo,
          reason: !amountMatches
            ? "Provider charged an amount different from the order"
            : !currencyMatches
              ? "Provider charged a different currency"
              : "Order was no longer payable when payment was confirmed",
        },
        update: {},
      });
      const updated = await transaction.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      return {
        payment: toPaymentView(updated),
        refund: {
          id: refund.id,
          reference: refund.reference,
          amountKobo: refund.amountKobo,
          providerReference: refund.providerReference,
          status: refund.status,
        },
      };
    });
  }

  async recordRefundResult(input: {
    refundId: string;
    providerReference: string;
    providerStatus: string;
  }): Promise<PaymentView> {
    const status =
      input.providerStatus === "processed" || input.providerStatus === "success"
        ? "SUCCESS"
        : input.providerStatus === "failed"
          ? "FAILED"
          : "PENDING";
    const knownRefund = await this.prisma.refund.findUnique({
      where: { id: input.refundId },
      select: {
        paymentId: true,
        payment: { select: { orderGroupId: true } },
      },
    });
    if (!knownRefund) {
      throw new AppError(404, "REFUND_NOT_FOUND", "Refund not found");
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OrderGroup"
        WHERE "id" = ${knownRefund.payment.orderGroupId}::uuid
        FOR UPDATE
      `;
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Payment" WHERE "id" = ${knownRefund.paymentId}::uuid FOR UPDATE
      `;
      await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Refund" WHERE "id" = ${input.refundId}::uuid FOR UPDATE
      `;
      const refund = await transaction.refund.findUniqueOrThrow({
        where: { id: input.refundId },
        select: {
          id: true,
          paymentId: true,
          amountKobo: true,
          status: true,
        },
      });
      if (refund.status === "SUCCESS") return;
      await transaction.refund.update({
        where: { id: refund.id },
        data: {
          providerReference: input.providerReference,
          status,
        },
      });
      if (status === "SUCCESS") {
        const payment = await transaction.payment.findUniqueOrThrow({
          where: { id: refund.paymentId },
          select: {
            amountKobo: true,
            orderGroupId: true,
            rawProviderPayload: true,
          },
        });
        if (
          capturedAmountKobo(payment.rawProviderPayload, payment.amountKobo) ===
          refund.amountKobo
        ) {
          await transaction.payment.update({
            where: { id: refund.paymentId },
            data: { status: "REFUNDED" },
          });
          await transaction.orderGroup.updateMany({
            where: { id: payment.orderGroupId, status: "CANCELLED" },
            data: { status: "REFUNDED" },
          });
        }
      }
    });
    const refund = await this.prisma.refund.findUniqueOrThrow({
      where: { id: input.refundId },
      select: { paymentId: true },
    });
    return this.getPayment(refund.paymentId);
  }

  async listPendingRefunds(
    limit: number,
    provider: PaymentProvider,
  ): Promise<PendingRefund[]> {
    const refunds = await this.prisma.refund.findMany({
      where: {
        status: "PENDING",
        payment: { is: { provider } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        reference: true,
        amountKobo: true,
        payment: { select: { providerReference: true } },
      },
    });
    return refunds.map((refund) => ({
      id: refund.id,
      reference: refund.reference,
      amountKobo: refund.amountKobo,
      paymentReference: refund.payment.providerReference,
    }));
  }

  private async markOrderGroupPaid(
    transaction: Prisma.TransactionClient,
    orderGroupId: string,
  ): Promise<void> {
    const orders = await transaction.order.findMany({
      where: { orderGroupId },
      select: { id: true, status: true },
      orderBy: { id: "asc" },
    });
    if (
      orders.length === 0 ||
      orders.some((order) => order.status !== "PENDING_PAYMENT")
    ) {
      throw new AppError(
        409,
        "ORDER_STATE_CHANGED",
        "Order state changed before payment confirmation",
      );
    }
    for (const order of orders) {
      assertOrderTransition(order.status, "PAID");
      await transaction.order.update({
        where: { id: order.id },
        data: { status: "PAID" },
      });
      await transaction.orderStatusEvent.create({
        data: {
          orderId: order.id,
          fromStatus: "PENDING_PAYMENT",
          toStatus: "PAID",
          reason: "Payment confirmed",
        },
      });
    }
    await transaction.orderGroup.update({
      where: { id: orderGroupId },
      data: { status: "PAID" },
    });
  }

  private async getPaymentConfirmation(
    paymentId: string,
  ): Promise<PaymentConfirmation> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    const refund = payment.refunds[0];
    return {
      payment: toPaymentView(payment),
      refund: refund
        ? {
            id: refund.id,
            reference: refund.reference,
            amountKobo: refund.amountKobo,
            providerReference: refund.providerReference,
            status: refund.status,
          }
        : null,
    };
  }

  private async getPayment(paymentId: string): Promise<PaymentView> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!payment) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    return toPaymentView(payment);
  }
}
