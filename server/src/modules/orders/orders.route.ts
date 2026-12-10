import type { FastifyInstance } from "fastify";
import { requireAppUser, requireRole } from "../../platform/auth";
import { parseInput } from "../../platform/errors";
import type { OrdersService } from "./orders.service";
import {
  OrderGroupParamsSchema,
  OrderListQuerySchema,
  OrderParamsSchema,
  SellerFulfillmentSchema,
  SellerOrderStatusSchema,
} from "./orders.schemas";

export function registerOrdersRoutes(
  app: FastifyInstance,
  service: OrdersService,
): void {
  app.post(
    "/checkout",
    { preHandler: requireRole("BUYER") },
    async (request, reply) => {
      const orderGroup = await service.createCheckout(
        requireAppUser(request).id,
        request.headers["idempotency-key"],
        request.body,
      );
      return reply.code(201).send(orderGroup);
    },
  );

  app.get("/orders", { preHandler: requireRole("BUYER") }, async (request) =>
    service.listBuyerOrders(
      requireAppUser(request).id,
      parseInput(OrderListQuerySchema, request.query),
    ),
  );

  app.get(
    "/orders/:orderGroupId",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(OrderGroupParamsSchema, request.params);
      return service.getBuyerOrder(
        requireAppUser(request).id,
        params.orderGroupId,
      );
    },
  );

  app.post(
    "/orders/:orderId/complete",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(OrderParamsSchema, request.params);
      return service.completeBuyerOrder(
        requireAppUser(request).id,
        params.orderId,
      );
    },
  );

  app.get(
    "/seller/orders",
    { preHandler: requireRole("SELLER") },
    async (request) =>
      service.listSellerOrders(
        requireAppUser(request).id,
        parseInput(OrderListQuerySchema, request.query),
      ),
  );

  app.patch(
    "/seller/orders/:orderId/status",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const params = parseInput(OrderParamsSchema, request.params);
      const body = parseInput(SellerOrderStatusSchema, request.body);
      return service.updateSellerOrderStatus(
        requireAppUser(request).id,
        params.orderId,
        body,
      );
    },
  );

  app.post(
    "/seller/orders/:orderId/fulfillment",
    { preHandler: requireRole("SELLER") },
    async (request) => {
      const params = parseInput(OrderParamsSchema, request.params);
      const body = parseInput(SellerFulfillmentSchema, request.body);
      return service.recordSellerFulfillment(
        requireAppUser(request).id,
        params.orderId,
        body,
      );
    },
  );
}
