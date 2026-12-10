import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { parseInput } from "../../platform/errors";
import {
  AdjustStockSchema,
  ProductIdParamsSchema,
  ReceiveStockSchema,
} from "./inventory.schemas";
import { InventoryService } from "./inventory.service";

export function registerInventoryRoutes(
  app: FastifyInstance,
  service: InventoryService,
): void {
  app.post(
    "/seller/products/:productId/stock/receive",
    { preHandler: requireRole("SELLER") },
    async (request, reply) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      const input = parseInput(ReceiveStockSchema, request.body);
      const stock = await service.receiveForSeller({
        ...input,
        productId,
        actorUserId: user.id,
      });
      return reply.code(200).send(stock);
    },
  );

  app.post(
    "/seller/products/:productId/stock/adjust",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const user = requireAppUser(request);
      const { productId } = parseInput(ProductIdParamsSchema, request.params);
      const input = parseInput(AdjustStockSchema, request.body);
      return service.adjustForSeller({
        ...input,
        productId,
        actorUserId: user.id,
      });
    },
  );
}
