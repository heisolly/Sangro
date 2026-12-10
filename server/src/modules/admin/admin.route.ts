import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { parseInput } from "../../platform/errors";
import type { WalletLedgerService } from "../wallet/wallet.service";
import type { AdminRepository } from "./admin.repository";
import {
  AdminAuditLogQuerySchema,
  AdminWalletAdjustmentKeySchema,
  AdminWalletAdjustmentSchema,
} from "./admin.schemas";

export function registerAdminRoutes(
  app: FastifyInstance,
  repository: AdminRepository,
  walletService: Pick<WalletLedgerService, "adjustForAdmin">,
): void {
  app.get(
    "/admin/audit-logs",
    { preHandler: requireRole("ADMIN") },
    async (request) => {
      const query = parseInput(AdminAuditLogQuerySchema, request.query);
      return repository.listAuditLogs(query);
    },
  );

  app.post(
    "/admin/wallet-adjustments",
    { preHandler: requireRole("ADMIN") },
    async (request) => {
      const admin = requireAppUser(request);
      const idempotencyKey = parseInput(
        AdminWalletAdjustmentKeySchema,
        request.headers["idempotency-key"],
      );
      const input = parseInput(AdminWalletAdjustmentSchema, request.body);
      return walletService.adjustForAdmin({
        ...input,
        adminUserId: admin.id,
        reference: `admin-wallet-adjustment:${idempotencyKey}`,
      });
    },
  );
}
