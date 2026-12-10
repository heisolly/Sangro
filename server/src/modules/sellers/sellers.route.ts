import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { AppError, parseInput } from "../../platform/errors";
import {
  CreateSellerApplicationSchema,
  ReviewSellerParamsSchema,
  ReviewSellerSchema,
} from "./sellers.schemas";
import type { SellersRepository } from "./sellers.repository";

export function registerSellersRoutes(
  app: FastifyInstance,
  repository: SellersRepository,
): void {
  app.post("/sellers/me", async (request, reply) => {
    const user = requireAppUser(request);
    if (!user.roles.includes("BUYER")) {
      throw new AppError(403, "FORBIDDEN", "A buyer profile is required");
    }
    const input = parseInput(CreateSellerApplicationSchema, request.body);
    const seller = await repository.apply(user.id, input);
    return reply.code(201).send(seller);
  });

  app.get("/sellers/me", async (request) => {
    const user = requireAppUser(request);
    const seller = await repository.findForUser(user.id);
    if (!seller)
      throw new AppError(404, "NOT_FOUND", "Seller profile not found");
    return seller;
  });

  app.patch(
    "/admin/sellers/:sellerId/review",
    { preHandler: requireRole("ADMIN") },
    async (request) => {
      const admin = requireAppUser(request);
      const { sellerId } = parseInput(ReviewSellerParamsSchema, request.params);
      const input = parseInput(ReviewSellerSchema, request.body);
      return repository.review(sellerId, admin.id, input);
    },
  );
}
