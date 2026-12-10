import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";
import {
  canonicalQuantity,
  milliToQuantity,
  PositiveQuantitySchema,
  quantityToMilli,
} from "./quantity";

export type StockOperation =
  | "RECEIVE"
  | "ADJUST_INCREASE"
  | "ADJUST_DECREASE"
  | "RESERVE"
  | "RELEASE"
  | "SELL";

export interface StockMutation {
  productId: string;
  quantity: string;
  reference: string;
  reason: string;
  operation: StockOperation;
  actorUserId: string | null;
  sellerUserId?: string;
  orderId?: string;
}

export interface StockView {
  productId: string;
  stockOnHand: string;
  stockReserved: string;
  availableStock: string;
}

export interface InventoryRepository {
  receiveForSeller(
    input: Omit<StockMutation, "operation" | "sellerUserId"> & {
      sellerUserId: string;
    },
  ): Promise<StockView>;
  adjustForSeller(
    input: Omit<StockMutation, "operation" | "sellerUserId"> & {
      sellerUserId: string;
      direction: "INCREASE" | "DECREASE";
    },
  ): Promise<StockView>;
  reserve(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView>;
  release(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView>;
  commitSale(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView>;
}

function isPrismaError(
  error: unknown,
  code: string,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Error && "code" in error && error.code === code;
}

function movementTypeFor(
  operation: StockOperation,
):
  | "STOCK_RECEIVED"
  | "STOCK_ADJUSTED"
  | "STOCK_RESERVED"
  | "STOCK_RELEASED"
  | "STOCK_SOLD" {
  switch (operation) {
    case "RECEIVE":
      return "STOCK_RECEIVED";
    case "ADJUST_INCREASE":
    case "ADJUST_DECREASE":
      return "STOCK_ADJUSTED";
    case "RESERVE":
      return "STOCK_RESERVED";
    case "RELEASE":
      return "STOCK_RELEASED";
    case "SELL":
      return "STOCK_SOLD";
  }
}

function storedReason(input: StockMutation): string {
  if (input.operation === "ADJUST_INCREASE") {
    return `INCREASE: ${input.reason}`;
  }
  if (input.operation === "ADJUST_DECREASE") {
    return `DECREASE: ${input.reason}`;
  }
  return input.reason;
}

function stockView(product: {
  id: string;
  stockOnHand: { toString(): string };
  stockReserved: { toString(): string };
}): StockView {
  const stockOnHand = product.stockOnHand.toString();
  const stockReserved = product.stockReserved.toString();
  const available =
    quantityToMilli(stockOnHand) - quantityToMilli(stockReserved);
  return {
    productId: product.id,
    stockOnHand,
    stockReserved,
    availableStock: milliToQuantity(available),
  };
}

export type OrderStockMutationInput = Omit<
  StockMutation,
  "operation" | "sellerUserId"
> & {
  orderId: string;
};

function sameMovement(
  existing: {
    productId: string;
    actorUserId: string | null;
    orderId: string | null;
    movementType: string;
    quantity: { toString(): string };
    reason: string | null;
  },
  input: StockMutation,
): boolean {
  return (
    existing.productId === input.productId &&
    existing.actorUserId === input.actorUserId &&
    existing.orderId === (input.orderId ?? null) &&
    existing.movementType === movementTypeFor(input.operation) &&
    quantityToMilli(existing.quantity.toString()) ===
      quantityToMilli(input.quantity) &&
    existing.reason === storedReason(input)
  );
}

async function findStock(
  client: Prisma.TransactionClient | PrismaClient,
  productId: string,
): Promise<StockView> {
  const product = await client.product.findUnique({
    where: { id: productId },
    select: { id: true, stockOnHand: true, stockReserved: true },
  });
  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  }
  return stockView(product);
}

export class PrismaInventoryRepository implements InventoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  receiveForSeller(
    input: Omit<StockMutation, "operation" | "sellerUserId"> & {
      sellerUserId: string;
    },
  ): Promise<StockView> {
    return this.mutate({ ...input, operation: "RECEIVE" });
  }

  adjustForSeller(
    input: Omit<StockMutation, "operation" | "sellerUserId"> & {
      sellerUserId: string;
      direction: "INCREASE" | "DECREASE";
    },
  ): Promise<StockView> {
    const { direction, ...mutation } = input;
    return this.mutate({
      ...mutation,
      operation:
        direction === "INCREASE" ? "ADJUST_INCREASE" : "ADJUST_DECREASE",
    });
  }

  reserve(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView> {
    return this.mutate({ ...input, operation: "RESERVE" });
  }

  reserveInTransaction(
    transaction: Prisma.TransactionClient,
    input: OrderStockMutationInput,
  ): Promise<StockView> {
    return this.applyMutation(
      transaction,
      this.normalizeMutation({ ...input, operation: "RESERVE" }),
    );
  }

  release(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView> {
    return this.mutate({ ...input, operation: "RELEASE" });
  }

  releaseInTransaction(
    transaction: Prisma.TransactionClient,
    input: OrderStockMutationInput,
  ): Promise<StockView> {
    return this.applyMutation(
      transaction,
      this.normalizeMutation({ ...input, operation: "RELEASE" }),
    );
  }

  commitSale(
    input: Omit<StockMutation, "operation" | "sellerUserId" | "orderId"> & {
      orderId: string;
    },
  ): Promise<StockView> {
    return this.mutate({ ...input, operation: "SELL" });
  }

  commitSaleInTransaction(
    transaction: Prisma.TransactionClient,
    input: OrderStockMutationInput,
  ): Promise<StockView> {
    return this.applyMutation(
      transaction,
      this.normalizeMutation({ ...input, operation: "SELL" }),
    );
  }

  private async mutate(input: StockMutation): Promise<StockView> {
    const mutation = this.normalizeMutation(input);

    try {
      return await this.prisma.$transaction((transaction) =>
        this.applyMutation(transaction, mutation),
      );
    } catch (error) {
      if (!isPrismaError(error, "P2002")) throw error;

      const existing = await this.prisma.inventoryMovement.findUnique({
        where: { reference: mutation.reference },
      });
      if (!existing || !sameMovement(existing, mutation)) {
        throw new AppError(
          409,
          "INVENTORY_REFERENCE_CONFLICT",
          "This inventory reference was already used for a different operation",
        );
      }
      return findStock(this.prisma, mutation.productId);
    }
  }

  private normalizeMutation(input: StockMutation): StockMutation {
    const parsedQuantity = PositiveQuantitySchema.safeParse(input.quantity);
    if (!parsedQuantity.success) {
      throw new AppError(400, "INVALID_QUANTITY", "Quantity must be positive");
    }
    if (!input.reference.trim() || input.reference.length > 200) {
      throw new AppError(
        400,
        "INVALID_REFERENCE",
        "Inventory reference is invalid",
      );
    }
    return {
      ...input,
      quantity: canonicalQuantity(parsedQuantity.data),
    };
  }

  private async applyMutation(
    transaction: Prisma.TransactionClient,
    mutation: StockMutation,
  ): Promise<StockView> {
    const existing = await transaction.inventoryMovement.findUnique({
      where: { reference: mutation.reference },
    });
    if (existing) {
      if (!sameMovement(existing, mutation)) {
        throw new AppError(
          409,
          "INVENTORY_REFERENCE_CONFLICT",
          "This inventory reference was already used for a different operation",
        );
      }
      return findStock(transaction, mutation.productId);
    }

    const updatedIds = await this.applyAtomicUpdate(transaction, mutation);
    if (updatedIds.length === 0) {
      await this.explainFailedUpdate(transaction, mutation);
    }

    await transaction.inventoryMovement.create({
      data: {
        productId: mutation.productId,
        actorUserId: mutation.actorUserId,
        orderId: mutation.orderId,
        movementType: movementTypeFor(mutation.operation),
        quantity: mutation.quantity,
        reference: mutation.reference,
        reason: storedReason(mutation),
      },
    });
    return findStock(transaction, mutation.productId);
  }

  private async applyAtomicUpdate(
    transaction: Prisma.TransactionClient,
    input: StockMutation,
  ): Promise<{ id: string }[]> {
    const quantity = input.quantity;
    await transaction.$queryRaw<{ id: string }[]>`
      SELECT product."id" AS id
      FROM "Product" AS product
      WHERE product."id" = ${input.productId}::uuid
      FOR UPDATE
    `;
    switch (input.operation) {
      case "RECEIVE":
      case "ADJUST_INCREASE":
        return transaction.$queryRaw<{ id: string }[]>`
          UPDATE "Product" AS product
          SET "stockOnHand" = product."stockOnHand" + ${quantity}::numeric,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE product."id" = ${input.productId}::uuid
            AND product."deletedAt" IS NULL
            AND EXISTS (
              SELECT 1
              FROM "Seller" AS seller
              WHERE seller."id" = product."sellerId"
                AND seller."userId" = ${input.sellerUserId}::uuid
                AND seller."status" = 'APPROVED'
                AND seller."deletedAt" IS NULL
            )
          RETURNING product."id" AS id
        `;

      case "ADJUST_DECREASE":
        return transaction.$queryRaw<{ id: string }[]>`
          UPDATE "Product" AS product
          SET "stockOnHand" = product."stockOnHand" - ${quantity}::numeric,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE product."id" = ${input.productId}::uuid
            AND product."deletedAt" IS NULL
            AND product."stockOnHand" - ${quantity}::numeric >= product."stockReserved"
            AND EXISTS (
              SELECT 1
              FROM "Seller" AS seller
              WHERE seller."id" = product."sellerId"
                AND seller."userId" = ${input.sellerUserId}::uuid
                AND seller."status" = 'APPROVED'
                AND seller."deletedAt" IS NULL
            )
          RETURNING product."id" AS id
        `;

      case "RESERVE":
        return transaction.$queryRaw<{ id: string }[]>`
          UPDATE "Product" AS product
          SET "stockReserved" = product."stockReserved" + ${quantity}::numeric,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE product."id" = ${input.productId}::uuid
            AND product."deletedAt" IS NULL
            AND product."status" = 'APPROVED'
            AND product."minimumOrderQuantity" <= ${quantity}::numeric
            AND product."stockOnHand" - product."stockReserved" >= ${quantity}::numeric
            AND (product."bestBeforeDate" IS NULL OR product."bestBeforeDate" >= CURRENT_DATE)
            AND (product."seasonStartsAt" IS NULL OR product."seasonStartsAt" <= CURRENT_DATE)
            AND (product."seasonEndsAt" IS NULL OR product."seasonEndsAt" >= CURRENT_DATE)
            AND EXISTS (
              SELECT 1
              FROM "Seller" AS seller
              WHERE seller."id" = product."sellerId"
                AND seller."status" = 'APPROVED'
                AND seller."deletedAt" IS NULL
            )
          RETURNING product."id" AS id
        `;

      case "RELEASE":
      case "SELL":
        if (input.operation === "RELEASE") {
          return transaction.$queryRaw<{ id: string }[]>`
            UPDATE "Product" AS product
            SET "stockReserved" = product."stockReserved" - ${quantity}::numeric,
                "updatedAt" = CURRENT_TIMESTAMP
            WHERE product."id" = ${input.productId}::uuid
              AND product."stockReserved" >= ${quantity}::numeric
              AND COALESCE((
                SELECT SUM(
                  CASE
                    WHEN movement."movementType" = 'STOCK_RESERVED' THEN movement."quantity"
                    WHEN movement."movementType" IN ('STOCK_RELEASED', 'STOCK_SOLD') THEN -movement."quantity"
                    ELSE 0
                  END
                )
                FROM "InventoryMovement" AS movement
                WHERE movement."productId" = product."id"
                  AND movement."orderId" = ${input.orderId}::uuid
              ), 0) >= ${quantity}::numeric
            RETURNING product."id" AS id
          `;
        }
        return transaction.$queryRaw<{ id: string }[]>`
          UPDATE "Product" AS product
          SET "stockOnHand" = product."stockOnHand" - ${quantity}::numeric,
              "stockReserved" = product."stockReserved" - ${quantity}::numeric,
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE product."id" = ${input.productId}::uuid
            AND product."stockOnHand" >= ${quantity}::numeric
            AND product."stockReserved" >= ${quantity}::numeric
            AND COALESCE((
              SELECT SUM(
                CASE
                  WHEN movement."movementType" = 'STOCK_RESERVED' THEN movement."quantity"
                  WHEN movement."movementType" IN ('STOCK_RELEASED', 'STOCK_SOLD') THEN -movement."quantity"
                  ELSE 0
                END
              )
              FROM "InventoryMovement" AS movement
              WHERE movement."productId" = product."id"
                AND movement."orderId" = ${input.orderId}::uuid
            ), 0) >= ${quantity}::numeric
          RETURNING product."id" AS id
        `;
    }
  }

  private async explainFailedUpdate(
    transaction: Prisma.TransactionClient,
    input: StockMutation,
  ): Promise<never> {
    const product = await transaction.product.findFirst({
      where: {
        id: input.productId,
        ...(input.operation === "RECEIVE" ||
        input.operation === "ADJUST_INCREASE" ||
        input.operation === "ADJUST_DECREASE"
          ? {
              seller: {
                userId: input.sellerUserId,
                status: "APPROVED",
                deletedAt: null,
              },
            }
          : {}),
        ...(input.operation !== "RELEASE" ? { deletedAt: null } : {}),
      },
      select: {
        id: true,
        status: true,
        minimumOrderQuantity: true,
        stockOnHand: true,
        stockReserved: true,
        bestBeforeDate: true,
        seasonStartsAt: true,
        seasonEndsAt: true,
        seller: { select: { status: true, deletedAt: true } },
      },
    });

    if (!product) {
      throw new AppError(
        404,
        "PRODUCT_UNAVAILABLE",
        "Product not found or unavailable to this account",
      );
    }
    if (input.operation === "RELEASE" || input.operation === "SELL") {
      throw new AppError(
        409,
        "INSUFFICIENT_RESERVED_STOCK",
        "The requested quantity is not currently reserved",
      );
    }

    const quantity = quantityToMilli(input.quantity);
    const available =
      quantityToMilli(product.stockOnHand.toString()) -
      quantityToMilli(product.stockReserved.toString());

    if (input.operation === "RESERVE") {
      const currentDate = new Date();
      currentDate.setUTCHours(0, 0, 0, 0);
      if (
        (product.bestBeforeDate !== null &&
          product.bestBeforeDate.getTime() < currentDate.getTime()) ||
        (product.seasonStartsAt !== null &&
          product.seasonStartsAt.getTime() > currentDate.getTime()) ||
        (product.seasonEndsAt !== null &&
          product.seasonEndsAt.getTime() < currentDate.getTime())
      ) {
        throw new AppError(
          404,
          "PRODUCT_UNAVAILABLE",
          "Product is unavailable",
        );
      }
      if (quantity < quantityToMilli(product.minimumOrderQuantity.toString())) {
        throw new AppError(
          400,
          "BELOW_MINIMUM_ORDER",
          "Quantity is below the product minimum order quantity",
        );
      }
      if (
        product.status !== "APPROVED" ||
        product.seller.status !== "APPROVED" ||
        product.seller.deletedAt !== null
      ) {
        throw new AppError(
          404,
          "PRODUCT_UNAVAILABLE",
          "Product is unavailable",
        );
      }
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        "There is not enough available stock",
      );
    }

    if (input.operation === "ADJUST_DECREASE" && quantity > available) {
      throw new AppError(
        409,
        "INSUFFICIENT_UNRESERVED_STOCK",
        "Stock adjustment cannot reduce inventory below reserved stock",
      );
    }
    throw new AppError(
      409,
      "INVENTORY_UPDATE_CONFLICT",
      "Inventory could not be updated",
    );
  }
}
