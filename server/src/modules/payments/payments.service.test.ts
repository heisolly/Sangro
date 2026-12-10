import { describe, expect, it, vi } from "vitest";
import { MockPaymentProvider } from "./mock-payment.provider";
import type {
  PaymentConfirmation,
  PaymentPreparation,
  PaymentView,
  PrismaPaymentsRepository,
} from "./payments.repository";
import { PaymentsService } from "./payments.service";
import type { PaymentProviderApi } from "./payment-provider";

const userId = "11111111-1111-4111-8111-111111111111";
const orderGroupId = "22222222-2222-4222-8222-222222222222";
const payment: PaymentView = {
  id: "33333333-3333-4333-8333-333333333333",
  orderGroupId,
  reference: "sangro_testref",
  status: "INITIATED",
  method: "CARD",
  amountKobo: "1200",
  currency: "NGN",
  authorizationUrl: null,
  refundStatus: null,
};

function createService(
  preparation: PaymentPreparation = {
    kind: "payment",
    payment,
    email: "buyer@example.test",
  },
  providerOverride?: PaymentProviderApi,
) {
  const calls: string[] = [];
  const paymentProviders: string[] = [];
  const resultProviders: string[] = [];
  const confirmation: PaymentConfirmation = {
    payment: { ...payment, status: "SUCCESS" },
    refund: null,
  };
  const repository: Pick<
    PrismaPaymentsRepository,
    | "preparePayment"
    | "saveAuthorizationUrl"
    | "getOwnedPaymentReference"
    | "recordProviderResult"
    | "recordRefundResult"
    | "listPendingRefunds"
  > = {
    async preparePayment(...args) {
      calls.push(`prepare:${args[2]}`);
      paymentProviders.push(args[3]);
      return preparation;
    },
    async saveAuthorizationUrl(id, url) {
      calls.push(`save:${url}`);
      return { ...payment, id, authorizationUrl: url };
    },
    async getOwnedPaymentReference() {
      calls.push("owner");
      return payment.reference;
    },
    async recordProviderResult(...args) {
      calls.push("record");
      resultProviders.push(args[2]);
      return confirmation;
    },
    async recordRefundResult() {
      calls.push("refund-result");
      return { ...payment, status: "REFUNDED" };
    },
    async listPendingRefunds() {
      calls.push("pending-refunds");
      return [];
    },
  };
  const defaultProvider: PaymentProviderApi = {
    name: "PAYSTACK",
    isConfigured() {
      return true;
    },
    async initializeTransaction(input) {
      calls.push(`initialize:${input.email}:${input.amountKobo}`);
      return "https://checkout.paystack.com/example";
    },
    async verifyTransaction(reference) {
      calls.push(`verify:${reference}`);
      return {
        reference,
        status: "success",
        amountKobo: 1200n,
        currency: "NGN",
        paidAt: null,
      };
    },
    async refundTransaction(input) {
      calls.push(`refund:${input.reference}:${input.amountKobo}`);
      return { providerReference: "refund-1", status: "processed" };
    },
    verifyWebhookSignature() {
      return true;
    },
  };
  const provider = providerOverride ?? defaultProvider;
  return {
    service: new PaymentsService(repository, provider),
    calls,
    paymentProviders,
    resultProviders,
    repository,
    preparation,
    confirmation,
    provider,
  };
}

describe("PaymentsService", () => {
  it("initializes a provider payment with validated idempotency input", async () => {
    const { service, calls, paymentProviders } = createService();
    const result = await service.startPayment(
      userId,
      { orderGroupId },
      " payment-1 ",
    );

    expect(result).toMatchObject({
      reference: payment.reference,
      authorizationUrl: "https://checkout.paystack.com/example",
    });
    expect(calls).toEqual([
      "prepare:payment-1",
      "initialize:buyer@example.test:1200",
      "save:https://checkout.paystack.com/example",
    ]);
    expect(paymentProviders).toEqual(["PAYSTACK"]);
  });

  it("returns wallet-only payment completion without contacting Paystack", async () => {
    const { service, calls } = createService({
      kind: "paid",
      orderGroupId,
    });

    await expect(
      service.startPayment(userId, { orderGroupId }, "wallet-only"),
    ).resolves.toEqual({ status: "PAID", orderGroupId });
    expect(calls).toEqual(["prepare:wallet-only"]);
  });

  it("checks ownership before provider verification", async () => {
    const { service, calls } = createService();
    const result = await service.verifyPayment(userId, {
      reference: payment.reference,
    });

    expect(result.status).toBe("SUCCESS");
    expect(calls).toEqual(["owner", `verify:${payment.reference}`, "record"]);
  });

  it("refunds captured charges when confirmation cannot fulfill the order", async () => {
    const { service, calls, provider, repository } = createService();
    vi.spyOn(provider, "verifyWebhookSignature").mockReturnValue(true);
    const rawBody = Buffer.from(
      JSON.stringify({
        event: "charge.success",
        data: { reference: payment.reference },
      }),
    );
    const result: PaymentConfirmation = {
      payment: { ...payment, status: "SUCCESS" },
      refund: {
        id: "44444444-4444-4444-8444-444444444444",
        reference: "payment-refund:payment-id",
        amountKobo: 1200n,
        providerReference: null,
        status: "PENDING",
      },
    };
    const record = vi.spyOn(repository, "recordProviderResult");
    record.mockResolvedValue(result);

    await service.handleWebhook(rawBody, "a".repeat(128));
    expect(calls).toContain(`refund:${payment.reference}:1200`);
    expect(calls).toContain("refund-result");
  });

  it("retries pending refunds with their stable provider idempotency reference", async () => {
    const { service, repository, provider } = createService();
    vi.spyOn(repository, "listPendingRefunds").mockResolvedValue([
      {
        id: "44444444-4444-4444-8444-444444444444",
        reference: "payment-refund:payment-id",
        amountKobo: 1200n,
        paymentReference: payment.reference,
      },
    ]);
    const refund = vi.spyOn(provider, "refundTransaction");
    const record = vi.spyOn(repository, "recordRefundResult");

    await expect(service.retryPendingRefunds(10)).resolves.toBe(1);
    expect(refund).toHaveBeenCalledWith({
      reference: payment.reference,
      amountKobo: 1200n,
      idempotencyKey: "payment-refund:payment-id",
    });
    expect(record).toHaveBeenCalledWith({
      refundId: "44444444-4444-4444-8444-444444444444",
      providerReference: "refund-1",
      providerStatus: "processed",
    });
  });

  it("fails the job when a pending refund cannot be retried", async () => {
    const { service, repository, provider } = createService();
    vi.spyOn(repository, "listPendingRefunds").mockResolvedValue([
      {
        id: "44444444-4444-4444-8444-444444444444",
        reference: "payment-refund:payment-id",
        amountKobo: 1200n,
        paymentReference: payment.reference,
      },
    ]);
    vi.spyOn(provider, "refundTransaction").mockRejectedValue(
      new Error("provider unavailable"),
    );

    await expect(service.retryPendingRefunds()).rejects.toThrow(
      "Failed to process 1 pending refund(s)",
    );
  });

  it("does not contact Paystack when there are no pending refunds", async () => {
    const { service, repository, provider } = createService();
    vi.spyOn(provider, "isConfigured").mockReturnValue(false);
    const list = vi.spyOn(repository, "listPendingRefunds");
    const refund = vi.spyOn(provider, "refundTransaction");

    await expect(service.retryPendingRefunds()).resolves.toBe(0);
    expect(list).toHaveBeenCalledOnce();
    expect(refund).not.toHaveBeenCalled();
  });

  it("surfaces missing provider configuration for pending refunds", async () => {
    const { service, repository, provider } = createService();
    vi.spyOn(provider, "isConfigured").mockReturnValue(false);
    vi.spyOn(repository, "listPendingRefunds").mockResolvedValue([
      {
        id: "44444444-4444-4444-8444-444444444444",
        reference: "payment-refund:payment-id",
        amountKobo: 1200n,
        paymentReference: payment.reference,
      },
    ]);
    const refund = vi.spyOn(provider, "refundTransaction");

    await expect(service.retryPendingRefunds()).rejects.toThrowError(
      expect.objectContaining({ code: "PAYMENTS_UNAVAILABLE" }),
    );
    expect(refund).not.toHaveBeenCalled();
  });

  it("rejects invalid webhook signatures before parsing or provider calls", async () => {
    const { service, calls, provider } = createService();
    vi.spyOn(provider, "verifyWebhookSignature").mockReturnValue(false);

    await expect(
      service.handleWebhook(Buffer.from("{}"), "invalid"),
    ).rejects.toThrowError(
      expect.objectContaining({ code: "INVALID_WEBHOOK_SIGNATURE" }),
    );
    expect(calls).toEqual([]);
  });

  it("acknowledges unrelated Paystack events without requiring transaction data", async () => {
    const { service, calls } = createService();
    await service.handleWebhook(
      Buffer.from('{"event":"subscription.create","data":{}}'),
      "valid-signature",
    );
    expect(calls).toEqual([]);
  });

  it("passes mock webhook results through the normal provider confirmation path", async () => {
    const mockProvider = new MockPaymentProvider(
      "local-test-secret-".padEnd(64, "x"),
      "http://localhost:4000",
    );
    await mockProvider.initializeTransaction({
      email: "buyer@example.test",
      reference: payment.reference,
      amountKobo: BigInt(payment.amountKobo),
    });
    const webhook = mockProvider.createWebhook(payment.reference, "success");
    const { service, resultProviders, calls } = createService(
      undefined,
      mockProvider,
    );

    await service.handleWebhook(webhook.rawBody, webhook.signature);

    expect(resultProviders).toEqual(["MOCK"]);
    expect(calls).toContain("record");
    expect(
      mockProvider.verifyWebhookSignature(webhook.rawBody, webhook.signature),
    ).toBe(true);
  });

  it("rejects invalid idempotency input before touching the repository", async () => {
    const { service, calls } = createService();
    await expect(
      service.startPayment(userId, { orderGroupId }, " "),
    ).rejects.toThrowError(expect.objectContaining({ statusCode: 400 }));
    expect(calls).toEqual([]);
  });
});
