import { createHash } from "node:crypto";
import type { InventoryRepository, StockView } from "./inventory.repository";
import { ReserveStockSchema } from "./inventory.schemas";
import { AppError, parseInput } from "../../platform/errors";
import { z } from "zod";

type SellerStockInput = {
  actorUserId: string;
  productId: string;
  quantity: string;
  reference: string;
  reason: string;
};

type OrderStockInput = {
  actorUserId: string;
  productId: string;
  quantity: string;
  reference: string;
  orderId: string;
};

export class InventoryService {
  constructor(private readonly repository: InventoryRepository) {}

  receiveForSeller(input: SellerStockInput): Promise<StockView> {
    return this.repository.receiveForSeller({
      productId: input.productId,
      sellerUserId: input.actorUserId,
      actorUserId: input.actorUserId,
      quantity: input.quantity,
      reference: `seller:${input.actorUserId}:${input.reference}`,
      reason: input.reason,
    });
  }

  adjustForSeller(
    input: SellerStockInput & { direction: "INCREASE" | "DECREASE" },
  ): Promise<StockView> {
    return this.repository.adjustForSeller({
      productId: input.productId,
      sellerUserId: input.actorUserId,
      actorUserId: input.actorUserId,
      quantity: input.quantity,
      reference: `seller:${input.actorUserId}:${input.reference}`,
      reason: input.reason,
      direction: input.direction,
    });
  }

  reserveForOrder(input: OrderStockInput): Promise<StockView> {
    const validated = this.validateOrderInput(input);
    return this.repository.reserve({
      ...validated,
      reference: this.orderReference("reserve", validated),
      reason: "Stock reserved for order",
    });
  }

  releaseForOrder(input: OrderStockInput): Promise<StockView> {
    const validated = this.validateOrderInput(input);
    return this.repository.release({
      ...validated,
      reference: this.orderReference("release", validated),
      reason: "Reserved stock released for order",
    });
  }

  commitSaleForOrder(input: OrderStockInput): Promise<StockView> {
    const validated = this.validateOrderInput(input);
    return this.repository.commitSale({
      ...validated,
      reference: this.orderReference("sale", validated),
      reason: "Reserved stock sold to order",
    });
  }

  private validateOrderInput(input: OrderStockInput) {
    const validated = parseInput(ReserveStockSchema, input);
    if (!z.string().uuid().safeParse(input.actorUserId).success) {
      throw new AppError(400, "INVALID_ACTOR", "Inventory actor ID is invalid");
    }
    return {
      productId: validated.productId,
      actorUserId: input.actorUserId,
      orderId: validated.orderId,
      quantity: validated.quantity,
      reference: validated.reference,
    };
  }

  private orderReference(
    operation: "reserve" | "release" | "sale",
    input: Pick<OrderStockInput, "orderId" | "productId" | "reference">,
  ): string {
    const actionId = createHash("sha256").update(input.reference).digest("hex");
    return `order:${input.orderId}:${input.productId}:${operation}:${actionId}`;
  }
}
