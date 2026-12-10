import { AppError } from "../../platform/errors";
import { quantityToMilli } from "../inventory/quantity";

export const MAX_KOBO = 9_223_372_036_854_775_807n;

export function calculateLineTotalKobo(
  pricePerUnitKobo: bigint,
  quantity: string,
): bigint {
  if (pricePerUnitKobo <= 0n) {
    throw new AppError(500, "INVALID_STORED_PRICE", "Product price is invalid");
  }
  const quantityMilli = quantityToMilli(quantity);
  if (quantityMilli <= 0n) {
    throw new AppError(
      400,
      "INVALID_QUANTITY",
      "Quantity must be greater than zero",
    );
  }

  const numerator = pricePerUnitKobo * quantityMilli;
  const lineTotalKobo = (numerator + 999n) / 1000n;
  if (lineTotalKobo > MAX_KOBO) {
    throw new AppError(
      400,
      "ORDER_TOTAL_TOO_LARGE",
      "Order line total exceeds the supported kobo range",
    );
  }
  return lineTotalKobo;
}

export function addKobo(left: bigint, right: bigint): bigint {
  const total = left + right;
  if (left < 0n || right < 0n || total > MAX_KOBO) {
    throw new AppError(
      400,
      "ORDER_TOTAL_TOO_LARGE",
      "Order total exceeds the supported kobo range",
    );
  }
  return total;
}
