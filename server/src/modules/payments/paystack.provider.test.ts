import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaystackPaymentProvider } from "./paystack.provider";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PaystackPaymentProvider", () => {
  it("initializes payments using exact integer kobo and the server secret", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: true,
          data: {
            reference: "sangro_reference",
            authorization_url: "https://checkout.paystack.com/example",
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new PaystackPaymentProvider(
      "sk_test_private",
      "https://sangro.example/checkout/callback",
    );

    await expect(
      provider.initializeTransaction({
        email: "buyer@example.test",
        reference: "sangro_reference",
        amountKobo: 150050n,
      }),
    ).resolves.toBe("https://checkout.paystack.com/example");

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(options?.headers).toMatchObject({
      Authorization: "Bearer sk_test_private",
    });
    expect(JSON.parse(String(options?.body))).toMatchObject({
      amount: 150050,
      reference: "sangro_reference",
      callback_url: "https://sangro.example/checkout/callback",
    });
  });

  it("verifies webhook signatures against the exact raw body", () => {
    const secret = "sk_test_private";
    const rawBody = Buffer.from('{"event":"charge.success"}');
    const signature = createHmac("sha512", secret)
      .update(rawBody)
      .digest("hex");
    const provider = new PaystackPaymentProvider(secret, undefined);

    expect(provider.verifyWebhookSignature(rawBody, signature)).toBe(true);
    expect(provider.verifyWebhookSignature(rawBody, "a".repeat(128))).toBe(
      false,
    );
    expect(provider.verifyWebhookSignature(rawBody, undefined)).toBe(false);
  });

  it("rejects amounts that cannot be represented exactly by provider JSON", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new PaystackPaymentProvider("sk_test_private", undefined);

    await expect(
      provider.initializeTransaction({
        email: "buyer@example.test",
        reference: "sangro_reference",
        amountKobo: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
      }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: "PAYMENT_AMOUNT_UNSUPPORTED" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
