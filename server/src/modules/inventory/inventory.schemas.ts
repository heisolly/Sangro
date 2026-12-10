import { z } from "zod";
import { NonNegativeQuantitySchema, PositiveQuantitySchema } from "./quantity";

export const ProductIdParamsSchema = z.object({
  productId: z.string().uuid(),
});

export const ReceiveStockSchema = z.object({
  quantity: PositiveQuantitySchema,
  reference: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const AdjustStockSchema = z.object({
  direction: z.enum(["INCREASE", "DECREASE"]),
  quantity: PositiveQuantitySchema,
  reference: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export const ReserveStockSchema = z.object({
  productId: z.string().uuid(),
  quantity: PositiveQuantitySchema,
  reference: z.string().min(1).max(200),
  orderId: z.string().uuid(),
});

export const ReleaseStockSchema = z.object({
  productId: z.string().uuid(),
  quantity: PositiveQuantitySchema,
  reference: z.string().min(1).max(200),
  orderId: z.string().uuid(),
});

export const CommitOrderStockSchema = ReserveStockSchema;

export const InitialStockSchema = NonNegativeQuantitySchema;
