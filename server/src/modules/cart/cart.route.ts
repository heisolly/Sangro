import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { parseInput } from "../../platform/errors";
import type { CartService } from "./cart.service";
import { CartItemParamsSchema, SetCartItemSchema } from "./cart.schemas";

export function registerCartRoutes(
  app: FastifyInstance,
  service: CartService,
): void {
  app.get("/cart", { preHandler: requireRole("BUYER") }, async (request) =>
    service.getCart(requireAppUser(request).id),
  );

  app.put(
    "/cart/items/:productId",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(CartItemParamsSchema, request.params);
      const body = parseInput(SetCartItemSchema, request.body);
      return service.setItem(
        requireAppUser(request).id,
        params.productId,
        body,
      );
    },
  );

  app.delete(
    "/cart/items/:productId",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(CartItemParamsSchema, request.params);
      return service.removeItem(requireAppUser(request).id, params.productId);
    },
  );
}
