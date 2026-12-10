import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, parseInput } from "../../platform/errors";
import { PaymentReferenceParamsSchema } from "./payments.schemas";
import type { PaymentsServiceApi } from "./payments.service";
import type { MockPaymentProvider } from "./mock-payment.provider";

const MockCheckoutQuerySchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i),
});

const MockPaymentOutcomeSchema = z.object({
  outcome: z.enum(["success", "failed"]),
});

function isLoopback(address: string): boolean {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

function renderMockCheckout(reference: string, token: string): string {
  const action = `/__dev/mock-payments/${encodeURIComponent(reference)}/simulate?token=${encodeURIComponent(token)}`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Sangro mock payment</title>
    <style>
      body { background: #f5f7f3; color: #172019; font: 16px system-ui, sans-serif; margin: 0; padding: 3rem 1rem; }
      main { background: #fff; border: 1px solid #dfe6dc; border-radius: 1rem; margin: 0 auto; max-width: 32rem; padding: 2rem; }
      h1 { margin-top: 0; }
      p { line-height: 1.5; }
      form { margin-top: 1rem; }
      button { background: #176b3a; border: 0; border-radius: .5rem; color: #fff; cursor: pointer; font: inherit; padding: .8rem 1rem; width: 100%; }
      button.secondary { background: #8d2932; }
      code { overflow-wrap: anywhere; }
    </style>
  </head>
  <body>
    <main>
      <h1>Mock payment</h1>
      <p>This local development checkout does not charge a real card. Choose a result to exercise the normal payment webhook flow.</p>
      <p>Reference: <code>${reference}</code></p>
      <form method="post" action="${action}">
        <input type="hidden" name="outcome" value="success">
        <button type="submit">Simulate successful payment</button>
      </form>
      <form method="post" action="${action}">
        <input type="hidden" name="outcome" value="failed">
        <button class="secondary" type="submit">Simulate failed payment</button>
      </form>
    </main>
  </body>
</html>`;
}

export function registerMockPaymentRoutes(
  app: FastifyInstance,
  service: PaymentsServiceApi,
  provider: MockPaymentProvider,
  callbackUrl: string,
): void {
  app.register(
    async (mockPayments) => {
      mockPayments.addContentTypeParser(
        "application/x-www-form-urlencoded",
        { parseAs: "string" },
        (_request, body, done) => {
          const formBody = Buffer.isBuffer(body) ? body.toString("utf8") : body;
          done(null, Object.fromEntries(new URLSearchParams(formBody)));
        },
      );

      mockPayments.get("/:reference", async (request, reply) => {
        if (!isLoopback(request.ip)) {
          throw new AppError(
            404,
            "MOCK_PAYMENT_NOT_FOUND",
            "Payment not found",
          );
        }
        const { reference } = parseInput(
          PaymentReferenceParamsSchema,
          request.params,
        );
        const { token } = parseInput(MockCheckoutQuerySchema, request.query);
        if (
          !provider.hasTransaction(reference) ||
          !provider.isCheckoutTokenValid(reference, token)
        ) {
          throw new AppError(
            404,
            "MOCK_PAYMENT_NOT_FOUND",
            "Payment not found",
          );
        }
        return reply
          .type("text/html; charset=utf-8")
          .send(renderMockCheckout(reference, token));
      });

      mockPayments.post("/:reference/simulate", async (request, reply) => {
        if (!isLoopback(request.ip)) {
          throw new AppError(
            404,
            "MOCK_PAYMENT_NOT_FOUND",
            "Payment not found",
          );
        }
        const { reference } = parseInput(
          PaymentReferenceParamsSchema,
          request.params,
        );
        const { token } = parseInput(MockCheckoutQuerySchema, request.query);
        if (
          !provider.hasTransaction(reference) ||
          !provider.isCheckoutTokenValid(reference, token)
        ) {
          throw new AppError(
            404,
            "MOCK_PAYMENT_NOT_FOUND",
            "Payment not found",
          );
        }
        const { outcome } = parseInput(MockPaymentOutcomeSchema, request.body);
        const webhook = provider.createWebhook(reference, outcome);
        await service.handleWebhook(webhook.rawBody, webhook.signature);

        const returnUrl = new URL(callbackUrl);
        returnUrl.searchParams.set("reference", reference);
        return reply.code(303).header("Location", returnUrl.toString()).send();
      });
    },
    { prefix: "/__dev/mock-payments" },
  );
}
