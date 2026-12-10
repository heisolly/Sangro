export type PaymentProviderName = "PAYSTACK" | "MOCK";

export type VerifiedPaymentTransaction = {
  reference: string;
  status: string;
  amountKobo: bigint;
  currency: string;
  paidAt: string | null;
};

export type PaymentRefundResult = {
  providerReference: string;
  status: string;
};

export interface PaymentProviderApi {
  readonly name: PaymentProviderName;
  isConfigured(): boolean;
  initializeTransaction(input: {
    email: string;
    reference: string;
    amountKobo: bigint;
  }): Promise<string>;
  verifyTransaction(reference: string): Promise<VerifiedPaymentTransaction>;
  refundTransaction(input: {
    reference: string;
    amountKobo: bigint;
    idempotencyKey: string;
  }): Promise<PaymentRefundResult>;
  verifyWebhookSignature(
    rawBody: Buffer,
    signature: string | undefined,
  ): boolean;
}
