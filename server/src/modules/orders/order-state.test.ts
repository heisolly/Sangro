import { describe, expect, it } from "vitest";
import { AppError } from "../../platform/errors";
import { assertOrderTransition, isOrderTransitionAllowed } from "./order-state";

describe("order state machine", () => {
  it("allows the expected buyer and seller fulfillment transitions", () => {
    expect(isOrderTransitionAllowed("PENDING_PAYMENT", "PAID")).toBe(true);
    expect(isOrderTransitionAllowed("PAID", "PROCESSING")).toBe(true);
    expect(isOrderTransitionAllowed("PROCESSING", "SHIPPED")).toBe(true);
    expect(isOrderTransitionAllowed("PROCESSING", "READY_FOR_PICKUP")).toBe(
      true,
    );
    expect(isOrderTransitionAllowed("DELIVERED", "COMPLETED")).toBe(true);
  });

  it("rejects skipped or terminal-state transitions", () => {
    expect(() =>
      assertOrderTransition("PENDING_PAYMENT", "SHIPPED"),
    ).toThrowError(expect.objectContaining({ statusCode: 409 }));
    expect(() =>
      assertOrderTransition("PARTIALLY_FULFILLED", "DELIVERED"),
    ).toThrowError(expect.objectContaining({ statusCode: 409 }));
    expect(() =>
      assertOrderTransition("SHIPPED", "PARTIALLY_FULFILLED"),
    ).toThrowError(expect.objectContaining({ statusCode: 409 }));
    expect(() => assertOrderTransition("COMPLETED", "PROCESSING")).toThrowError(
      AppError,
    );
  });
});
