import { z } from "zod";

export const PaymentOrderGroupParamsSchema = z.object({
  orderGroupId: z.string().uuid(),
});

export const PaymentReferenceParamsSchema = z.object({
  reference: z.string().trim().min(1).max(100),
});

export const PaymentIdempotencyKeySchema = z.string().trim().min(1).max(200);

export const PaystackWebhookEnvelopeSchema = z.object({
  event: z.string(),
  data: z.unknown(),
});

export const PaystackWebhookDataSchema = z.object({
  reference: z.string().min(1).max(100),
});
