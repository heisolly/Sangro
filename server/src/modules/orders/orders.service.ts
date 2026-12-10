import { AppError, parseInput } from "../../platform/errors";
import type {
  OrderGroupView,
  OrderView,
  CursorPage,
  OrdersRepository,
} from "./orders.repository";
import {
  CheckoutIdempotencyKeySchema,
  CheckoutSchema,
  OrderGroupParamsSchema,
  OrderListQuerySchema,
  OrderParamsSchema,
  SellerOrderStatusSchema,
  SellerFulfillmentSchema,
  type OrderListQuery,
  type SellerFulfillmentInput,
  type SellerOrderStatusInput,
} from "./orders.schemas";

export class OrdersService {
  constructor(
    private readonly repository: OrdersRepository,
    private readonly paymentExpiryMinutes = 30,
  ) {}

  createCheckout(
    buyerId: string,
    idempotencyKey: unknown,
    input: unknown,
  ): Promise<OrderGroupView> {
    const key = parseInput(CheckoutIdempotencyKeySchema, idempotencyKey);
    const checkout = parseInput(CheckoutSchema, input);
    return this.repository.createCheckout(
      buyerId,
      key,
      checkout,
      this.paymentExpiryMinutes,
    );
  }

  listBuyerOrders(
    buyerId: string,
    query: unknown,
  ): Promise<CursorPage<OrderGroupView>> {
    return this.repository.listBuyerOrders(
      buyerId,
      parseInput(OrderListQuerySchema, query),
    );
  }

  async getBuyerOrder(
    buyerId: string,
    orderGroupId: string,
  ): Promise<OrderGroupView> {
    const params = parseInput(OrderGroupParamsSchema, { orderGroupId });
    const group = await this.repository.getBuyerOrder(
      buyerId,
      params.orderGroupId,
    );
    if (!group) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }
    return group;
  }

  listSellerOrders(
    sellerUserId: string,
    query: OrderListQuery,
  ): Promise<CursorPage<OrderView>> {
    return this.repository.listSellerOrders(
      sellerUserId,
      parseInput(OrderListQuerySchema, query),
    );
  }

  updateSellerOrderStatus(
    sellerUserId: string,
    orderId: string,
    input: SellerOrderStatusInput,
  ): Promise<OrderView> {
    const params = parseInput(OrderParamsSchema, { orderId });
    const status = parseInput(SellerOrderStatusSchema, input).status;
    return this.repository.updateSellerOrderStatus(
      sellerUserId,
      params.orderId,
      status,
    );
  }

  recordSellerFulfillment(
    sellerUserId: string,
    orderId: string,
    input: SellerFulfillmentInput,
  ): Promise<OrderView> {
    const params = parseInput(OrderParamsSchema, { orderId });
    const fulfillment = parseInput(SellerFulfillmentSchema, input);
    return this.repository.recordSellerFulfillment(
      sellerUserId,
      params.orderId,
      fulfillment,
    );
  }

  completeBuyerOrder(buyerId: string, orderId: string): Promise<OrderView> {
    const params = parseInput(OrderParamsSchema, { orderId });
    return this.repository.completeBuyerOrder(buyerId, params.orderId);
  }

  expirePendingOrders(
    expiredBefore = new Date(),
    limit = 100,
  ): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new AppError(
        400,
        "INVALID_BATCH_LIMIT",
        "Expiry batch limit is invalid",
      );
    }
    return this.repository.expirePendingOrders(expiredBefore, limit);
  }
}
