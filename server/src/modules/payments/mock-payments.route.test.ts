import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPaymentProvider } from "./mock-payment.provider";
import { registerMockPaymentRoutes } from "./mock-payments.route";
import type { PaymentsServiceApi } from "./payments.service";

const reference = `sangro_${"b".repeat(32)}`;
const callbackUrl = "http://localhost:3000/payment/callback";
const secret = "local-test-secret-".padEnd(64, "x");

function createMockCheckout() {
  const provider = new MockPaymentProvider(secret, "http://localhost:4000");
  const handleWebhook = vi.fn(async () => {});
  const service: PaymentsServiceApi = {
    async startPayment() {
      throw new Error("Not used in this test");
    },
    async verifyPayment() {
      throw new Error("Not used in this test");
    },
    handleWebhook,
  };
  const app = Fastify({ logger: false });
  registerMockPaymentRoutes(app, service, provider, callbackUrl);

  return { app, provider, handleWebhook };
}

afterEach(async () => {
  vi.restoreAllMocks();
});

describe("mock payment checkout routes", () => {
  it("uses the signed webhook handler for successful and failed outcomes", async () => {
    const { app, provider, handleWebhook } = createMockCheckout();
    await app.ready();
    const checkout = new URL(
      await provider.initializeTransaction({
        email: "buyer@example.test",
        reference,
        amountKobo: 2500n,
      }),
    );
    const path = `${checkout.pathname}${checkout.search}`;

    const page = await app.inject({ method: "GET", url: path });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body).toContain("Simulate successful payment");
    expect(page.body).toContain("Simulate failed payment");

    const success = await app.inject({
      method: "POST",
      url: `${checkout.pathname}/simulate${checkout.search}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "outcome=success",
    });
    expect(success.statusCode).toBe(303);
    expect(success.headers.location).toBe(
      `${callbackUrl}?reference=${reference}`,
    );
    expect(handleWebhook).toHaveBeenCalledOnce();
    const [rawBody, signature] = handleWebhook.mock.calls[0];
    expect(JSON.parse(rawBody.toString("utf8"))).toMatchObject({
      event: "charge.success",
      data: { reference, amount: 2500, currency: "NGN" },
    });
    expect(signature).toMatch(/^[a-f0-9]{128}$/);
    expect(provider.verifyWebhookSignature(rawBody, signature)).toBe(true);

    const failure = await app.inject({
      method: "POST",
      url: `${checkout.pathname}/simulate${checkout.search}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "outcome=failed",
    });
    expect(failure.statusCode).toBe(409);
    await app.close();
  });

  it("does not simulate a payment with an invalid capability token", async () => {
    const { app, provider, handleWebhook } = createMockCheckout();
    await app.ready();
    await provider.initializeTransaction({
      email: "buyer@example.test",
      reference,
      amountKobo: 2500n,
    });

    const response = await app.inject({
      method: "POST",
      url: `/__dev/mock-payments/${reference}/simulate?token=${"0".repeat(64)}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "outcome=success",
    });

    expect(response.statusCode).toBe(404);
    expect(handleWebhook).not.toHaveBeenCalled();
    await app.close();
  });
});
