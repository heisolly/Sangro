import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../../platform/errors";
import type {
  PaymentProviderApi,
  PaymentRefundResult,
  VerifiedPaymentTransaction,
} from "./payment-provider";

export type MockPaymentOutcome = "success" | "failed";

export type MockWebhook = {
  rawBody: Buffer;
  signature: string;
};

type MockTransaction = {
  amountKobo: bigint;
  status: "pending" | MockPaymentOutcome;
  paidAt: string | null;
};

export class MockPaymentProvider implements PaymentProviderApi {
  readonly name = "MOCK" as const;
  private readonly transactions = new Map<string, MockTransaction>();

  constructor(
    private readonly secret: string,
    private readonly apiBaseUrl: string,
  ) {
    if (secret.length < 32) {
      throw new Error("Mock payment secret must be at least 32 characters.");
    }
    new URL(apiBaseUrl);
  }

  isConfigured(): boolean {
    return true;
  }

  async initializeTransaction(input: {
    email: string;
    reference: string;
    amountKobo: bigint;
  }): Promise<string> {
    this.assertSupportedAmount(input.amountKobo);
    const existing = this.transactions.get(input.reference);
    if (existing && existing.amountKobo !== input.amountKobo) {
      throw new AppError(
        409,
        "MOCK_PAYMENT_CONFLICT",
        "The mock payment reference already has a different amount",
      );
    }
    if (!existing) {
      this.transactions.set(input.reference, {
        amountKobo: input.amountKobo,
        status: "pending",
        paidAt: null,
      });
    }

    return this.checkoutUrl(input.reference);
  }

  async verifyTransaction(
    reference: string,
  ): Promise<VerifiedPaymentTransaction> {
    const transaction = this.transactions.get(reference);
    if (!transaction) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    return {
      reference,
      status: transaction.status,
      amountKobo: transaction.amountKobo,
      currency: "NGN",
      paidAt: transaction.paidAt,
    };
  }

  async refundTransaction(input: {
    reference: string;
    amountKobo: bigint;
    idempotencyKey: string;
  }): Promise<PaymentRefundResult> {
    if (!this.transactions.has(input.reference)) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    this.assertSupportedAmount(input.amountKobo);
    const id = createHash("sha256")
      .update(input.idempotencyKey)
      .digest("hex")
      .slice(0, 24);
    return {
      providerReference: `mock_refund_${id}`,
      status: "processed",
    };
  }

  verifyWebhookSignature(
    rawBody: Buffer,
    signature: string | undefined,
  ): boolean {
    if (!signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
    const expected = createHmac("sha512", this.secret).update(rawBody).digest();
    const provided = Buffer.from(signature, "hex");
    return (
      provided.length === expected.length && timingSafeEqual(provided, expected)
    );
  }

  hasTransaction(reference: string): boolean {
    return this.transactions.has(reference);
  }

  isCheckoutTokenValid(reference: string, token: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(token)) return false;
    const expected = Buffer.from(this.checkoutToken(reference), "hex");
    const provided = Buffer.from(token, "hex");
    return (
      expected.length === provided.length && timingSafeEqual(expected, provided)
    );
  }

  createWebhook(reference: string, outcome: MockPaymentOutcome): MockWebhook {
    const transaction = this.transactions.get(reference);
    if (!transaction) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    if (transaction.status !== "pending" && transaction.status !== outcome) {
      throw new AppError(
        409,
        "MOCK_PAYMENT_ALREADY_COMPLETED",
        "The mock payment already has a different final result",
      );
    }

    transaction.status = outcome;
    transaction.paidAt =
      outcome === "success"
        ? (transaction.paidAt ?? new Date().toISOString())
        : null;
    const rawBody = Buffer.from(
      JSON.stringify({
        event: outcome === "success" ? "charge.success" : "charge.failed",
        data: {
          reference,
          amount: Number(transaction.amountKobo),
          currency: "NGN",
          status: outcome,
          paid_at: transaction.paidAt,
        },
      }),
    );
    const signature = createHmac("sha512", this.secret)
      .update(rawBody)
      .digest("hex");
    return { rawBody, signature };
  }

  private checkoutUrl(reference: string): string {
    const url = new URL(
      `/__dev/mock-payments/${encodeURIComponent(reference)}`,
      this.apiBaseUrl,
    );
    url.searchParams.set("token", this.checkoutToken(reference));
    return url.toString();
  }

  private checkoutToken(reference: string): string {
    return createHmac("sha256", this.secret)
      .update(`sangro-mock-checkout:${reference}`)
      .digest("hex");
  }

  private assertSupportedAmount(amountKobo: bigint): void {
    if (amountKobo <= 0n || amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError(
        400,
        "PAYMENT_AMOUNT_UNSUPPORTED",
        "Payment amount is outside the provider's supported range",
      );
    }
  }
}
