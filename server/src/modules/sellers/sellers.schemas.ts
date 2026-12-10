import { z } from "zod";

export const CreateSellerApplicationSchema = z
  .object({
    businessName: z.string().trim().min(1).max(160).nullable().optional(),
    farmName: z.string().trim().min(1).max(160).nullable().optional(),
    farmGatePickup: z.boolean().default(false),
    pickupAddressId: z.string().uuid().optional(),
  })
  .refine((value) => value.businessName || value.farmName, {
    message: "Provide a business name or farm name",
    path: ["businessName"],
  })
  .refine((value) => value.farmGatePickup === Boolean(value.pickupAddressId), {
    message:
      "A pickup address is required only when farm-gate pickup is enabled",
    path: ["pickupAddressId"],
  });

export const ReviewSellerParamsSchema = z.object({
  sellerId: z.string().uuid(),
});

export const ReviewSellerSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]),
  reason: z.string().trim().min(5).max(500),
});

export type CreateSellerApplicationInput = z.infer<
  typeof CreateSellerApplicationSchema
>;
export type ReviewSellerInput = z.infer<typeof ReviewSellerSchema>;
