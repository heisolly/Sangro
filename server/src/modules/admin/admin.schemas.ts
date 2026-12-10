import { z } from "zod";
import { AdjustWalletSchema } from "../wallet/wallet.schemas";

export const AdminAuditLogQuerySchema = z
  .object({
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    actorUserId: z.string().uuid().optional(),
    action: z.string().trim().min(1).max(64).optional(),
    entityType: z.string().trim().min(1).max(64).optional(),
    entityId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const AdminWalletAdjustmentSchema = AdjustWalletSchema.omit({
  adminUserId: true,
  reference: true,
  orderGroupId: true,
  orderId: true,
});

export const AdminWalletAdjustmentKeySchema = z.string().trim().min(1).max(160);

export type AdminAuditLogQuery = z.infer<typeof AdminAuditLogQuerySchema>;
