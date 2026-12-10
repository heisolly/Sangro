import type { OrderStatus } from "../../generated/prisma/client";
import { AppError } from "../../platform/errors";

const allowedTransitions: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: ["PAID", "CANCELLED"],
  PAID: ["PROCESSING", "PARTIALLY_FULFILLED", "CANCELLED"],
  PROCESSING: [
    "SHIPPED",
    "READY_FOR_PICKUP",
    "PARTIALLY_FULFILLED",
    "CANCELLED",
  ],
  PARTIALLY_FULFILLED: ["SHIPPED", "READY_FOR_PICKUP", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  READY_FOR_PICKUP: ["DELIVERED"],
  DELIVERED: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: ["REFUNDED"],
  REFUNDED: [],
};

export function assertOrderTransition(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
): void {
  if (!allowedTransitions[fromStatus].includes(toStatus)) {
    throw new AppError(
      409,
      "INVALID_ORDER_TRANSITION",
      `Cannot change order status from ${fromStatus} to ${toStatus}`,
    );
  }
}

export function isOrderTransitionAllowed(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
): boolean {
  return allowedTransitions[fromStatus].includes(toStatus);
}
