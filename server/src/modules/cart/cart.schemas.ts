import { z } from "zod";
import { PositiveQuantitySchema } from "../inventory/quantity";

export const CartItemParamsSchema = z.object({
  productId: z.string().uuid(),
});

export const SetCartItemSchema = z
  .object({
    quantity: PositiveQuantitySchema,
  })
  .strict();

export type SetCartItemInput = z.infer<typeof SetCartItemSchema>;
