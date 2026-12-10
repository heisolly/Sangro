import { describe, expect, it } from "vitest";
import {
  milliToQuantity,
  NonNegativeQuantitySchema,
  PositiveQuantitySchema,
  quantityToMilli,
} from "./quantity";

describe("inventory quantity representation", () => {
  it("uses integer milli-units without floating-point arithmetic", () => {
    expect(quantityToMilli("0.001")).toBe(1n);
    expect(quantityToMilli("12.34")).toBe(12340n);
    expect(milliToQuantity(12341n)).toBe("12.341");
  });

  it("rejects zero, negatives, and more than three decimal places", () => {
    expect(PositiveQuantitySchema.safeParse("0").success).toBe(false);
    expect(PositiveQuantitySchema.safeParse("-1").success).toBe(false);
    expect(PositiveQuantitySchema.safeParse("not-a-number").success).toBe(
      false,
    );
    expect(NonNegativeQuantitySchema.safeParse("1.0001").success).toBe(false);
    expect(NonNegativeQuantitySchema.safeParse("1.000").success).toBe(true);
  });
});
