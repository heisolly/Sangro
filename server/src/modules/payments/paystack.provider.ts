import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AppError } from "../../platform/errors";
import type {
  PaymentProviderApi,
  PaymentRefundResult,
  VerifiedPaymentTransaction,
} from "./payment-provider";

const InitializeResponseSchema = z.object({
  status: z.literal(true),
  data: z.object({
    reference: z.string(),
    authorization_url: z.string().url(),
  }),
});

const VerifyResponseSchema = z.object({
  status: z.literal(true),
  data: z.object({
    reference: z.string(),
    status: z.string(),
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    currency: z.string(),
    paid_at: z.string().nullable().optional(),
  }),
});

const RefundResponseSchema = z.object({
  status: z.literal(true),
  data: z.object({
    id: z.union([z.string(), z.number()]),
    status: z.string(),
  }),
});

export class PaystackPaymentProvider implements PaymentProviderApi {
  readonly name = "PAYSTACK" as const;

  constructor(
    private readonly secretKey: string | undefined,
    private readonly callbackUrl: string | undefined,
  ) {}

  isConfigured(): boolean {
    return this.secretKey !== undefined;
  }

  async initializeTransaction(input: {
    email: string;
    reference: string;
    amountKobo: bigint;
  }): Promise<string> {
    const amount = this.safeProviderAmount(input.amountKobo);
    const data = await this.request("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({
        email: input.email,
        amount,
        reference: input.reference,
        channels: ["card"],
        ...(this.callbackUrl ? { callback_url: this.callbackUrl } : {}),
      }),
      headers: { "Idempotency-Key": input.reference },
    });
    const parsed = InitializeResponseSchema.safeParse(data);
    if (!parsed.success || parsed.data.data.reference !== input.reference) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider returned an invalid initialization response",
      );
    }
    return parsed.data.data.authorization_url;
  }

  async verifyTransaction(
    reference: string,
  ): Promise<VerifiedPaymentTransaction> {
    const data = await this.request(
      `/transaction/verify/${encodeURIComponent(reference)}`,
      { method: "GET" },
    );
    const parsed = VerifyResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider returned an invalid verification response",
      );
    }
    if (parsed.data.data.reference !== reference) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider verified a different transaction",
      );
    }
    if (
      parsed.data.data.paid_at &&
      !Number.isFinite(Date.parse(parsed.data.data.paid_at))
    ) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider returned an invalid payment timestamp",
      );
    }
    return {
      reference: parsed.data.data.reference,
      status: parsed.data.data.status,
      amountKobo: BigInt(parsed.data.data.amount),
      currency: parsed.data.data.currency,
      paidAt: parsed.data.data.paid_at ?? null,
    };
  }

  async refundTransaction(input: {
    reference: string;
    amountKobo: bigint;
    idempotencyKey: string;
  }): Promise<PaymentRefundResult> {
    const data = await this.request("/refund", {
      method: "POST",
      headers: { "Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify({
        transaction: input.reference,
        amount: this.safeProviderAmount(input.amountKobo),
      }),
    });
    const parsed = RefundResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider returned an invalid refund response",
      );
    }
    return {
      providerReference: String(parsed.data.data.id),
      status: parsed.data.data.status,
    };
  }

  verifyWebhookSignature(
    rawBody: Buffer,
    signature: string | undefined,
  ): boolean {
    if (!this.secretKey || !signature || !/^[a-f0-9]{128}$/i.test(signature)) {
      return false;
    }
    const expected = createHmac("sha512", this.secretKey)
      .update(rawBody)
      .digest();
    const provided = Buffer.from(signature, "hex");
    return (
      provided.length === expected.length && timingSafeEqual(provided, expected)
    );
  }

  private async request(
    path: string,
    input: {
      method: "GET" | "POST";
      body?: string;
      headers?: Record<string, string>;
    },
  ): Promise<unknown> {
    if (!this.secretKey) {
      throw new AppError(
        503,
        "PAYMENTS_UNAVAILABLE",
        "Payment processing is not configured",
      );
    }
    let response: Response;
    try {
      response = await fetch(`https://api.paystack.co${path}`, {
        method: input.method,
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          ...(input.body ? { "Content-Type": "application/json" } : {}),
          ...input.headers,
        },
        ...(input.body ? { body: input.body } : {}),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_UNAVAILABLE",
        "The payment provider could not be reached",
      );
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_INVALID_RESPONSE",
        "The payment provider returned invalid JSON",
      );
    }
    if (!response.ok) {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER_ERROR",
        "The payment provider could not process the request",
      );
    }
    return responseBody;
  }

  private safeProviderAmount(amountKobo: bigint): number {
    if (amountKobo <= 0n || amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError(
        400,
        "PAYMENT_AMOUNT_UNSUPPORTED",
        "Payment amount is outside the provider's supported range",
      );
    }
    return Number(amountKobo);
  }
}
