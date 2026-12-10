import type { FastifyInstance } from "fastify";
import { AppError, parseInput } from "../../platform/errors";
import { requireAppUser, requireRole } from "../../platform/auth";
import type { PaymentsServiceApi } from "./payments.service";
import {
  PaymentOrderGroupParamsSchema,
  PaymentReferenceParamsSchema,
} from "./payments.schemas";

export function registerPaymentsRoutes(
  app: FastifyInstance,
  service: PaymentsServiceApi,
): void {
  app.post(
    "/orders/:orderGroupId/payments",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(PaymentOrderGroupParamsSchema, request.params);
      return service.startPayment(
        requireAppUser(request).id,
        params,
        request.headers["idempotency-key"],
      );
    },
  );

  app.post(
    "/payments/:reference/verify",
    { preHandler: requireRole("BUYER") },
    async (request) => {
      const params = parseInput(PaymentReferenceParamsSchema, request.params);
      return service.verifyPayment(requireAppUser(request).id, params);
    },
  );
}

export function registerPaystackWebhookRoute(
  app: FastifyInstance,
  service: PaymentsServiceApi,
): void {
  app.register(
    async (webhooks) => {
      webhooks.removeContentTypeParser("application/json");
      webhooks.addContentTypeParser(
        "application/json",
        { parseAs: "buffer" },
        (_request, body, done) => done(null, body),
      );
      webhooks.post("/", async (request) => {
        if (!Buffer.isBuffer(request.body)) {
          throw new AppError(400, "INVALID_WEBHOOK", "Webhook body is invalid");
        }
        const signature = request.headers["x-paystack-signature"];
        if (Array.isArray(signature)) {
          throw new AppError(
            401,
            "INVALID_WEBHOOK_SIGNATURE",
            "Invalid signature",
          );
        }
        await service.handleWebhook(request.body, signature);
        return { received: true };
      });
    },
    { prefix: "/webhooks/paystack" },
  );
}
