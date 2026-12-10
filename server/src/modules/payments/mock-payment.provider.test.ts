import { describe, expect, it } from "vitest";
import { MockPaymentProvider } from "./mock-payment.provider";

const secret = "local-test-secret-".padEnd(64, "x");
const reference = `sangro_${"a".repeat(32)}`;

describe("MockPaymentProvider", () => {
  it("creates a local checkout URL and signs a successful payment webhook", async () => {
    const provider = new MockPaymentProvider(secret, "http://localhost:4000");
    const authorizationUrl = await provider.initializeTransaction({
      email: "buyer@example.test",
      reference,
      amountKobo: 150050n,
    });
    const checkout = new URL(authorizationUrl);
    const token = checkout.searchParams.get("token");

    expect(checkout.origin).toBe("http://localhost:4000");
    expect(checkout.pathname).toBe(`/__dev/mock-payments/${reference}`);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(token && provider.isCheckoutTokenValid(reference, token)).toBe(true);

    const webhook = provider.createWebhook(reference, "success");
    const payload = JSON.parse(webhook.rawBody.toString("utf8"));
    expect(
      provider.verifyWebhookSignature(webhook.rawBody, webhook.signature),
    ).toBe(true);
    await expect(provider.verifyTransaction(reference)).resolves.toMatchObject({
      status: "success",
      amountKobo: 150050n,
      currency: "NGN",
    });
    expect(payload).toMatchObject({
      event: "charge.success",
      data: { reference, amount: 150050, currency: "NGN", status: "success" },
    });
  });

  it("supports idempotent duplicate webhook simulation but rejects conflicting outcomes", async () => {
    const provider = new MockPaymentProvider(secret, "http://localhost:4000");
    await provider.initializeTransaction({
      email: "buyer@example.test",
      reference,
      amountKobo: 1200n,
    });

    const first = provider.createWebhook(reference, "failed");
    const duplicate = provider.createWebhook(reference, "failed");
    expect(duplicate.rawBody.equals(first.rawBody)).toBe(true);
    expect(duplicate.signature).toBe(first.signature);
    expect(() => provider.createWebhook(reference, "success")).toThrowError(
      expect.objectContaining({ code: "MOCK_PAYMENT_ALREADY_COMPLETED" }),
    );
  });

  it("rejects unknown payment references and invalid checkout tokens", async () => {
    const provider = new MockPaymentProvider(secret, "http://localhost:4000");

    expect(provider.isCheckoutTokenValid(reference, "bad-token")).toBe(false);
    await expect(provider.verifyTransaction(reference)).rejects.toThrowError(
      expect.objectContaining({ code: "PAYMENT_NOT_FOUND" }),
    );
  });
});
