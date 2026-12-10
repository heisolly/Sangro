"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/brand-logo";
import type { Payment } from "../../../lib/marketplace";
import {
  apiRequest,
  getErrorMessage,
  type StartPaymentResult,
} from "../../../lib/marketplace";
import { getSupabaseBrowserClient } from "../../../lib/supabase-browser";

type VerificationState =
  | { status: "loading" }
  | { status: "verified"; payment: Payment }
  | { status: "sign_in" }
  | { status: "error"; message: string };

export default function PaymentCallback({
  reference,
}: {
  reference: string | null;
}) {
  const [verification, setVerification] = useState<VerificationState>({
    status: "loading",
  });
  const [retryBusy, setRetryBusy] = useState(false);
  const [retryError, setRetryError] = useState("");

  async function retryPayment() {
    if (verification.status !== "verified") return;
    setRetryBusy(true);
    setRetryError("");
    try {
      const { data, error } =
        await getSupabaseBrowserClient().auth.getSession();
      if (error) throw error;
      if (!data.session) throw new Error("Sign in to retry this payment.");
      const result = await apiRequest<StartPaymentResult>(
        `/v1/orders/${verification.payment.orderGroupId}/payments`,
        {
          method: "POST",
          token: data.session.access_token,
          headers: { "Idempotency-Key": crypto.randomUUID() },
        },
      );
      if ("authorizationUrl" in result && result.authorizationUrl) {
        window.location.assign(result.authorizationUrl);
        return;
      }
      if ("status" in result && result.status === "PAID") {
        setVerification({
          status: "verified",
          payment: { ...verification.payment, status: "SUCCESS" },
        });
        return;
      }
      if ("authorizationUrl" in result) {
        setVerification({ status: "verified", payment: result });
      }
    } catch (error) {
      setRetryError(getErrorMessage(error));
    } finally {
      setRetryBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (!reference) {
          throw new Error("The payment return did not include a reference.");
        }
        const { data, error } =
          await getSupabaseBrowserClient().auth.getSession();
        if (error) throw error;
        if (!data.session) {
          if (active) setVerification({ status: "sign_in" });
          return;
        }
        const payment = await apiRequest<Payment>(
          `/v1/payments/${encodeURIComponent(reference)}/verify`,
          { method: "POST", token: data.session.access_token },
        );
        if (active) setVerification({ status: "verified", payment });
      } catch (error) {
        if (active) {
          setVerification({ status: "error", message: getErrorMessage(error) });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [reference]);

  const successful =
    verification.status === "verified" &&
    verification.payment.status === "SUCCESS";

  return (
    <main className="callback-page">
      <Link className="brand" href="/" aria-label="Sangro home">
        <BrandLogo />
      </Link>
      <section className="callback-card" aria-live="polite">
        <span
          className={`callback-icon${successful ? " is-success" : ""}`}
          aria-hidden="true"
        >
          {verification.status === "loading"
            ? "…"
            : successful
              ? "✓"
              : verification.status === "error"
                ? "!"
                : "↗"}
        </span>
        {verification.status === "loading" && (
          <>
            <p className="eyebrow">VERIFYING PAYMENT</p>
            <h1>Confirming your payment.</h1>
            <p className="callback-copy">
              Please keep this page open while we securely verify your payment.
            </p>
          </>
        )}
        {verification.status === "verified" && (
          <>
            <p className="eyebrow">
              {successful ? "PAYMENT CONFIRMED" : "PAYMENT UPDATE"}
            </p>
            <h1>
              {successful
                ? "Your order is on its way."
                : "We couldn’t confirm payment yet."}
            </h1>
            <p className="callback-copy">
              {successful
                ? "Thanks for supporting local growers. Your order has been confirmed."
                : verification.payment.status === "FAILED"
                  ? "Your last payment attempt failed. You can try another secure payment while the order is still pending."
                  : `Current payment status: ${verification.payment.status.toLowerCase()}. Your order may still be pending; check again shortly or contact support if the amount was charged.`}
            </p>
            {verification.payment.status === "FAILED" && (
              <>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => void retryPayment()}
                  disabled={retryBusy}
                >
                  {retryBusy ? "Preparing payment…" : "Try payment again"}
                </button>
                {retryError && (
                  <p className="inline-error" role="alert">
                    {retryError}
                  </p>
                )}
              </>
            )}
          </>
        )}
        {verification.status === "sign_in" && (
          <>
            <p className="eyebrow">SIGN IN REQUIRED</p>
            <h1>Let’s verify your payment.</h1>
            <p className="callback-copy">
              Sign in to the Sangro account used for this order, then return
              here to check the payment securely.
            </p>
            <Link className="button button-primary" href="/">
              Go to Sangro to sign in <span aria-hidden="true">→</span>
            </Link>
          </>
        )}
        {verification.status === "error" && (
          <>
            <p className="eyebrow">PAYMENT VERIFICATION</p>
            <h1>We couldn’t verify that payment.</h1>
            <p className="callback-copy">{verification.message}</p>
            <button
              type="button"
              className="button button-outline"
              onClick={() => window.location.reload()}
            >
              Try verification again
            </button>
          </>
        )}
        {verification.status === "verified" && (
          <p className="callback-reference">
            Reference: {verification.payment.reference}
          </p>
        )}
        <Link className="callback-home" href="/">
          Return to the market
        </Link>
      </section>
    </main>
  );
}
