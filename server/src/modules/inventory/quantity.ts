import { z } from "zod";

const QUANTITY_PATTERN = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;

export const NonNegativeQuantitySchema = z
  .string()
  .regex(QUANTITY_PATTERN, "Use a non-negative quantity with up to 3 decimals");

export const PositiveQuantitySchema = NonNegativeQuantitySchema.refine(
  (value) => QUANTITY_PATTERN.test(value) && quantityToMilli(value) > 0n,
  "Quantity must be greater than zero",
);

export function quantityToMilli(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

export function milliToQuantity(value: bigint): string {
  const whole = value / 1000n;
  const fraction = (value % 1000n).toString().padStart(3, "0");
  return `${whole}.${fraction}`;
}

export function canonicalQuantity(value: string): string {
  return milliToQuantity(quantityToMilli(value));
}
