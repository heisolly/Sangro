import { z } from "zod";

const MAX_KOBO = 9_223_372_036_854_775_807n;

export const WalletUserIdSchema = z.string().uuid();

const positiveKoboStringSchema = z.string().superRefine((value, context) => {
  if (!/^[1-9]\d*$/.test(value) || value.length > 19) {
    context.addIssue({
      code: "custom",
      message: "Amount must be a positive integer number of kobo",
    });
    return;
  }
  if (BigInt(value) > MAX_KOBO) {
    context.addIssue({
      code: "custom",
      message: "Amount exceeds the supported kobo range",
    });
  }
});

const baseMutationShape = {
  userId: WalletUserIdSchema,
  amountKobo: positiveKoboStringSchema,
  reference: z.string().trim().min(1).max(200),
  orderGroupId: z.string().uuid().optional(),
  orderId: z.string().uuid().optional(),
  note: z.string().trim().max(500).optional(),
};

export const CreditWalletSchema = z
  .object({
    ...baseMutationShape,
    reason: z.enum(["REFUND", "CANCELLED_ORDER", "PROMO"]),
  })
  .strict();

export const DebitWalletSchema = z
  .object({
    ...baseMutationShape,
    orderGroupId: z.string().uuid(),
  })
  .strict();

export const AdjustWalletSchema = z
  .object({
    ...baseMutationShape,
    direction: z.enum(["CREDIT", "DEBIT"]),
    adminUserId: z.string().uuid(),
    note: z.string().trim().min(1).max(500),
  })
  .strict();

export type CreditWalletInput = z.infer<typeof CreditWalletSchema>;
export type DebitWalletInput = z.infer<typeof DebitWalletSchema>;
export type AdjustWalletInput = z.infer<typeof AdjustWalletSchema>;
