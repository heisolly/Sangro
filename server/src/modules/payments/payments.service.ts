import { AppError, parseInput } from "../../platform/errors";
import {
  PaymentIdempotencyKeySchema,
  PaymentOrderGroupParamsSchema,
  PaymentReferenceParamsSchema,
  PaystackWebhookDataSchema,
  PaystackWebhookEnvelopeSchema,
} from "./payments.schemas";
import type {
  PaymentConfirmation,
  PaymentPreparation,
  PaymentView,
  PrismaPaymentsRepository,
} from "./payments.repository";
import type { PaymentProviderApi } from "./payment-provider";

type PaymentsRepositoryApi = Pick<
  PrismaPaymentsRepository,
  | "preparePayment"
  | "saveAuthorizationUrl"
  | "getOwnedPaymentReference"
  | "recordProviderResult"
  | "recordRefundResult"
  | "listPendingRefunds"
>;

export interface PaymentsBackgroundServiceApi {
  retryPendingRefunds(limit?: number): Promise<number>;
}

export type StartPaymentResult =
  { status: "PAID"; orderGroupId: string } | PaymentView;

export interface PaymentsServiceApi {
  startPayment(
    userId: string,
    paramsInput: unknown,
    idempotencyKey: unknown,
  ): Promise<StartPaymentResult>;
  verifyPayment(userId: string, paramsInput: unknown): Promise<PaymentView>;
  handleWebhook(rawBody: Buffer, signature: string | undefined): Promise<void>;
}

export class PaymentsService
  implements PaymentsServiceApi, PaymentsBackgroundServiceApi
{
  constructor(
    private readonly repository: PaymentsRepositoryApi,
    private readonly provider: PaymentProviderApi,
  ) {}

  async startPayment(
    userId: string,
    paramsInput: unknown,
    idempotencyKey: unknown,
  ): Promise<StartPaymentResult> {
    const params = parseInput(PaymentOrderGroupParamsSchema, paramsInput);
    const key = parseInput(PaymentIdempotencyKeySchema, idempotencyKey);
    const preparation = await this.repository.preparePayment(
      userId,
      params.orderGroupId,
      key,
      this.provider.name,
      this.provider.isConfigured(),
    );
    if (preparation.kind === "paid") {
      return { status: "PAID", orderGroupId: preparation.orderGroupId };
    }
    return this.initializeIfNeeded(preparation);
  }

  async verifyPayment(
    userId: string,
    paramsInput: unknown,
  ): Promise<PaymentView> {
    const params = parseInput(PaymentReferenceParamsSchema, paramsInput);
    const ownedReference = await this.repository.getOwnedPaymentReference(
      userId,
      params.reference,
      this.provider.name,
    );
    const verified = await this.provider.verifyTransaction(ownedReference);
    const confirmation = await this.repository.recordProviderResult(
      userId,
      verified,
      this.provider.name,
    );
    if (!confirmation) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    }
    return this.processRefundIfNeeded(confirmation);
  }

  async handleWebhook(
    rawBody: Buffer,
    signature: string | undefined,
  ): Promise<void> {
    if (!this.provider.verifyWebhookSignature(rawBody, signature)) {
      throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Invalid signature");
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new AppError(
        400,
        "INVALID_WEBHOOK",
        "Webhook body is invalid JSON",
      );
    }
    const webhook = parseInput(PaystackWebhookEnvelopeSchema, payload);
    if (
      webhook.event !== "charge.success" &&
      webhook.event !== "charge.failed"
    ) {
      return;
    }
    const data = parseInput(PaystackWebhookDataSchema, webhook.data);
    const verified = await this.provider.verifyTransaction(data.reference);
    const confirmation = await this.repository.recordProviderResult(
      null,
      verified,
      this.provider.name,
    );
    if (!confirmation) return;
    await this.processRefundIfNeeded(confirmation);
  }

  async retryPendingRefunds(limit = 25): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new AppError(
        400,
        "INVALID_BATCH_LIMIT",
        "Refund batch limit is invalid",
      );
    }
    const refunds = await this.repository.listPendingRefunds(
      limit,
      this.provider.name,
    );
    if (refunds.length === 0) return 0;
    if (!this.provider.isConfigured()) {
      throw new AppError(
        503,
        "PAYMENTS_UNAVAILABLE",
        "Pending refunds cannot be processed because the payment provider is not configured",
      );
    }

    const failures: unknown[] = [];
    for (const refund of refunds) {
      try {
        const result = await this.provider.refundTransaction({
          reference: refund.paymentReference,
          amountKobo: refund.amountKobo,
          idempotencyKey: refund.reference,
        });
        await this.repository.recordRefundResult({
          refundId: refund.id,
          providerReference: result.providerReference,
          providerStatus: result.status,
        });
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `Failed to process ${failures.length} pending refund(s)`,
      );
    }
    return refunds.length;
  }

  private async initializeIfNeeded(
    preparation: Extract<PaymentPreparation, { kind: "payment" }>,
  ): Promise<PaymentView> {
    const payment = preparation.payment;
    if (payment.status !== "INITIATED" || payment.authorizationUrl) {
      return payment;
    }
    const authorizationUrl = await this.provider.initializeTransaction({
      email: preparation.email,
      reference: payment.reference,
      amountKobo: BigInt(payment.amountKobo),
    });
    return this.repository.saveAuthorizationUrl(payment.id, authorizationUrl);
  }

  private async processRefundIfNeeded(
    confirmation: PaymentConfirmation,
  ): Promise<PaymentView> {
    const refund = confirmation.refund;
    if (!refund || refund.status !== "PENDING") return confirmation.payment;
    const result = await this.provider.refundTransaction({
      reference: confirmation.payment.reference,
      amountKobo: refund.amountKobo,
      idempotencyKey: refund.reference,
    });
    return this.repository.recordRefundResult({
      refundId: refund.id,
      providerReference: result.providerReference,
      providerStatus: result.status,
    });
  }
}
