import { z } from "zod";
import { NonNegativeQuantitySchema } from "../inventory/quantity";

const nonNegativeKoboStringSchema = z.string().superRefine((value, context) => {
  if (!/^(?:0|[1-9]\d*)$/.test(value) || value.length > 19) {
    context.addIssue({
      code: "custom",
      message: "Amount must be a non-negative integer number of kobo",
    });
    return;
  }
  if (BigInt(value) > 9_223_372_036_854_775_807n) {
    context.addIssue({
      code: "custom",
      message: "Amount exceeds the supported kobo range",
    });
  }
});

export const CheckoutSchema = z
  .object({
    addressId: z.string().uuid().optional(),
    walletAmountKobo: nonNegativeKoboStringSchema.default("0"),
    fulfillment: z
      .array(
        z
          .object({
            sellerId: z.string().uuid(),
            method: z.enum(["DELIVERY", "FARM_GATE_PICKUP"]),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict()
  .superRefine((input, context) => {
    const sellerIds = input.fulfillment.map(({ sellerId }) => sellerId);
    if (new Set(sellerIds).size !== sellerIds.length) {
      context.addIssue({
        code: "custom",
        path: ["fulfillment"],
        message: "Each seller must have exactly one fulfillment method",
      });
    }
    if (
      input.fulfillment.some(({ method }) => method === "DELIVERY") &&
      !input.addressId
    ) {
      context.addIssue({
        code: "custom",
        path: ["addressId"],
        message: "A delivery address is required for delivery orders",
      });
    }
  });

export const CheckoutIdempotencyKeySchema = z.string().trim().min(1).max(200);

export const OrderGroupParamsSchema = z.object({
  orderGroupId: z.string().uuid(),
});

export const OrderParamsSchema = z.object({
  orderId: z.string().uuid(),
});

export const OrderListQuerySchema = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const SellerOrderStatusSchema = z
  .object({
    status: z.enum(["PROCESSING", "SHIPPED", "READY_FOR_PICKUP", "DELIVERED"]),
  })
  .strict();

export const SellerFulfillmentSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            orderItemId: z.string().uuid(),
            fulfilledQuantity: NonNegativeQuantitySchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .superRefine((input, context) => {
    const itemIds = input.items.map(({ orderItemId }) => orderItemId);
    if (new Set(itemIds).size !== itemIds.length) {
      context.addIssue({
        code: "custom",
        path: ["items"],
        message: "Each order item may appear only once",
      });
    }
  });

export type CheckoutInput = z.infer<typeof CheckoutSchema>;
export type OrderListQuery = z.infer<typeof OrderListQuerySchema>;
export type SellerOrderStatusInput = z.infer<typeof SellerOrderStatusSchema>;
export type SellerFulfillmentInput = z.infer<typeof SellerFulfillmentSchema>;
