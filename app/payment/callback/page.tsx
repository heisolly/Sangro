import { Suspense } from "react";
import PaymentCallback from "./payment-callback";

type PaymentCallbackPageProps = {
  searchParams: Promise<{
    reference?: string | string[];
    trxref?: string | string[];
  }>;
};

export default function PaymentCallbackPage({
  searchParams,
}: PaymentCallbackPageProps) {
  return (
    <Suspense
      fallback={
        <main className="callback-page">
          <section className="callback-card" aria-live="polite">
            <span className="callback-icon" aria-hidden="true">
              …
            </span>
            <p className="eyebrow">VERIFYING WITH PAYSTACK</p>
            <h1>Confirming your payment.</h1>
            <p className="callback-copy">
              Please keep this page open while we securely verify your payment.
            </p>
          </section>
        </main>
      }
    >
      <PaymentCallbackContent searchParams={searchParams} />
    </Suspense>
  );
}

async function PaymentCallbackContent({
  searchParams,
}: PaymentCallbackPageProps) {
  const params = await searchParams;
  const referenceValue = params.reference ?? params.trxref;
  const reference = Array.isArray(referenceValue)
    ? referenceValue[0]
    : referenceValue;

  return <PaymentCallback reference={reference ?? null} />;
}
