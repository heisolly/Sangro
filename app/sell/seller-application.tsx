"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { BrandLogo } from "@/components/brand-logo";
import {
  ApiError,
  apiRequest,
  getErrorMessage,
  type Address,
} from "../../lib/marketplace";
import { getSupabaseBrowserClient } from "../../lib/supabase-browser";

type SellerApplicationView = {
  id: string;
  farmName: string | null;
  businessName: string | null;
  status: string;
  rejectionReason: string | null;
};

function getUserName(session: Session | null) {
  const metadata = session?.user.user_metadata;
  return {
    firstName:
      typeof metadata?.first_name === "string" ? metadata.first_name : "",
    lastName: typeof metadata?.last_name === "string" ? metadata.last_name : "",
  };
}

async function loadSellerApplication(
  token: string,
): Promise<SellerApplicationView | null> {
  try {
    return await apiRequest<SellerApplicationView>("/v1/sellers/me", {
      token,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export default function SellerApplication() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<"sign_in" | "sign_up">("sign_up");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState("");
  const [application, setApplication] = useState<SellerApplicationView | null>(
    null,
  );
  const [applicationOwner, setApplicationOwner] = useState<string | null>(null);
  const [applicationLoading, setApplicationLoading] = useState(false);
  const [applicationLoadError, setApplicationLoadError] = useState("");
  const [applicationLoadAttempt, setApplicationLoadAttempt] = useState(0);
  const [applicationBusy, setApplicationBusy] = useState(false);
  const [applicationError, setApplicationError] = useState("");
  const [farmName, setFarmName] = useState("");
  const [farmGatePickup, setFarmGatePickup] = useState(false);
  const [savedPickupAddressId, setSavedPickupAddressId] = useState("");

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void Promise.resolve()
      .then(() => {
        if (!active) return null;
        const supabase = getSupabaseBrowserClient();
        const { data } = supabase.auth.onAuthStateChange(
          (_event, nextSession) => {
            if (!active) return;
            const name = getUserName(nextSession);
            setSession(nextSession);
            setFirstName(name.firstName);
            setLastName(name.lastName);
            setAuthReady(true);
          },
        );
        unsubscribe = () => data.subscription.unsubscribe();
        return supabase.auth.getSession();
      })
      .then((result) => {
        if (!active || !result) return;
        if (result.error) throw result.error;
        const name = getUserName(result.data.session);
        setSession(result.data.session);
        setFirstName(name.firstName);
        setLastName(name.lastName);
        setAuthReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(getErrorMessage(error));
        setAuthReady(true);
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!session) return;

    const name = getUserName(session);
    if (!name.firstName.trim() || !name.lastName.trim()) return;

    let active = true;
    void Promise.resolve()
      .then(async () => {
        if (!active) return;
        setApplicationLoading(true);
        setApplicationLoadError("");
        await apiRequest("/v1/users/me", {
          method: "POST",
          token: session.access_token,
          body: name,
        });
        const currentApplication = await loadSellerApplication(
          session.access_token,
        );
        if (active) {
          setApplication(currentApplication);
          setApplicationOwner(session.user.id);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setApplication(null);
          setApplicationOwner(session.user.id);
          setApplicationLoadError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) setApplicationLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applicationLoadAttempt, session]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    setNotice("");

    try {
      const supabase = getSupabaseBrowserClient();
      if (authMode === "sign_up") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              first_name: firstName.trim(),
              last_name: lastName.trim(),
            },
          },
        });
        if (error) throw error;
        setNotice(
          data.session
            ? "Your account is ready. Submit your seller application below."
            : "Check your inbox to confirm your email, then sign in to continue.",
        );
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        setNotice("You are signed in. Continue with your seller application.");
      }
    } catch (error) {
      setAuthError(getErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setApplicationBusy(true);
    setApplicationError("");
    setNotice("");

    try {
      const formData = new FormData(event.currentTarget);
      const profileName = {
        firstName: String(formData.get("firstName") ?? firstName).trim(),
        lastName: String(formData.get("lastName") ?? lastName).trim(),
      };
      await apiRequest("/v1/users/me", {
        method: "POST",
        token: session.access_token,
        body: profileName,
      });

      const updatedUser = await getSupabaseBrowserClient().auth.updateUser({
        data: {
          first_name: profileName.firstName,
          last_name: profileName.lastName,
        },
      });
      if (updatedUser.error) throw updatedUser.error;

      let pickupAddressId = savedPickupAddressId;
      if (farmGatePickup && !pickupAddressId) {
        const address = await apiRequest<Address>("/v1/users/me/addresses", {
          method: "POST",
          token: session.access_token,
          body: {
            label: "Farm pickup",
            recipient: String(formData.get("recipient") ?? "").trim(),
            phone: String(formData.get("phone") ?? "").trim(),
            addressLine1: String(formData.get("addressLine1") ?? "").trim(),
            city: String(formData.get("city") ?? "").trim(),
            state: String(formData.get("state") ?? "").trim(),
            lga: String(formData.get("lga") ?? "").trim(),
            isDefault: false,
          },
        });
        pickupAddressId = address.id;
        setSavedPickupAddressId(address.id);
      }

      const submittedApplication = await apiRequest<SellerApplicationView>(
        "/v1/sellers/me",
        {
          method: "POST",
          token: session.access_token,
          body: {
            farmName: String(formData.get("farmName") ?? "").trim(),
            farmGatePickup,
            ...(farmGatePickup ? { pickupAddressId } : {}),
          },
        },
      );
      setApplication(submittedApplication);
      setApplicationOwner(session.user.id);
      setNotice("Your seller application has been submitted for review.");
    } catch (error) {
      setApplicationError(getErrorMessage(error));
    } finally {
      setApplicationBusy(false);
    }
  }

  const nameRequired = Boolean(
    session &&
    (!getUserName(session).firstName.trim() ||
      !getUserName(session).lastName.trim()),
  );
  const currentApplication =
    session && !nameRequired && applicationOwner === session.user.id
      ? application
      : null;
  const showingApplicationLoading = Boolean(
    session &&
    !nameRequired &&
    (applicationLoading || applicationOwner !== session.user.id),
  );

  return (
    <div className="seller-page">
      <header className="seller-header">
        <Link className="brand" href="/" aria-label="Sangro home">
          <BrandLogo />
        </Link>
        <Link className="seller-back-link" href="/">
          Back to the market
        </Link>
      </header>

      <main className="seller-layout">
        <section className="seller-intro">
          <p className="eyebrow">GROWN WITH CARE, SOLD WITH PURPOSE</p>
          <h1>Bring your harvest to more tables.</h1>
          <p>
            Apply to sell on Sangro and connect your farm with people looking
            for fresh, seasonal produce.
          </p>
          <ol className="seller-steps">
            <li>
              <span>01</span>
              <div>
                <strong>Tell us about your farm</strong>
                <p>Share the name shoppers will see on your listings.</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>We review your application</strong>
                <p>Our team checks every seller before products go live.</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>List your seasonal produce</strong>
                <p>Once approved, add harvests as they become available.</p>
              </div>
            </li>
          </ol>
        </section>

        <section className="seller-panel" aria-labelledby="seller-form-title">
          {!authReady || showingApplicationLoading ? (
            <p className="seller-loading" role="status">
              Getting things ready…
            </p>
          ) : !session ? (
            <>
              <p className="eyebrow">SELL ON SANGRO</p>
              <h2 id="seller-form-title">
                {authMode === "sign_up"
                  ? "Create your account"
                  : "Welcome back"}
              </h2>
              <p className="dialog-description">
                You’ll need an account to submit and manage a seller
                application.
              </p>
              <form className="auth-form" onSubmit={submitAuth}>
                {authMode === "sign_up" && (
                  <div className="form-grid">
                    <label className="field-label">
                      First name
                      <input
                        name="firstName"
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                        autoComplete="given-name"
                        required
                      />
                    </label>
                    <label className="field-label">
                      Last name
                      <input
                        name="lastName"
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                        autoComplete="family-name"
                        required
                      />
                    </label>
                  </div>
                )}
                <label className="field-label">
                  Email address
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </label>
                <label className="field-label">
                  Password
                  <input
                    name="password"
                    type="password"
                    autoComplete={
                      authMode === "sign_up"
                        ? "new-password"
                        : "current-password"
                    }
                    minLength={authMode === "sign_up" ? 8 : undefined}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </label>
                {authError && (
                  <p className="inline-error" role="alert">
                    {authError}
                  </p>
                )}
                {notice && (
                  <p className="inline-success" role="status">
                    {notice}
                  </p>
                )}
                <button
                  type="submit"
                  className="button button-primary full-width"
                  disabled={authBusy}
                >
                  {authBusy
                    ? "Please wait…"
                    : authMode === "sign_up"
                      ? "Create account"
                      : "Sign in"}
                </button>
              </form>
              <p className="switch-auth">
                {authMode === "sign_up"
                  ? "Already have an account?"
                  : "New to Sangro?"}{" "}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAuthMode((mode) =>
                      mode === "sign_up" ? "sign_in" : "sign_up",
                    );
                    setAuthError("");
                    setNotice("");
                  }}
                >
                  {authMode === "sign_up" ? "Sign in" : "Create an account"}
                </button>
              </p>
            </>
          ) : currentApplication ? (
            <>
              <p className="eyebrow">SELLER APPLICATION</p>
              <h2 id="seller-form-title">
                {currentApplication.status === "APPROVED"
                  ? "You’re approved."
                  : currentApplication.status === "REJECTED"
                    ? "Application update"
                    : currentApplication.status === "SUSPENDED"
                      ? "Seller access paused"
                      : "Application received."}
              </h2>
              <p className="dialog-description">
                {currentApplication.status === "APPROVED"
                  ? "Your seller profile is approved. You can continue to your seller tools as they become available."
                  : currentApplication.status === "REJECTED"
                    ? currentApplication.rejectionReason ||
                      "Your application was not approved. Contact Sangro support if you need more information."
                    : currentApplication.status === "SUSPENDED"
                      ? "Your seller account is currently paused. Contact Sangro support for next steps."
                      : "Our team is reviewing your farm profile. We’ll update you when the review is complete."}
              </p>
              <div className="seller-status">
                <span>Farm</span>
                <strong>
                  {currentApplication.farmName ||
                    currentApplication.businessName ||
                    "Your farm"}
                </strong>
                <span>Status</span>
                <strong>{currentApplication.status.replace(/_/g, " ")}</strong>
              </div>
              {notice && (
                <p className="inline-success" role="status">
                  {notice}
                </p>
              )}
            </>
          ) : session && applicationLoadError ? (
            <>
              <p className="eyebrow">SELLER APPLICATION</p>
              <h2 id="seller-form-title">We couldn’t load your application.</h2>
              <p className="inline-error" role="alert">
                {applicationLoadError}
              </p>
              <button
                type="button"
                className="button button-outline full-width"
                onClick={() =>
                  setApplicationLoadAttempt((attempt) => attempt + 1)
                }
              >
                Try again
              </button>
            </>
          ) : (
            <>
              <p className="eyebrow">SELLER APPLICATION</p>
              <h2 id="seller-form-title">Tell us about your farm.</h2>
              <p className="dialog-description">
                Your application will be reviewed before your products appear in
                the market.
              </p>
              <form className="auth-form" onSubmit={submitApplication}>
                {nameRequired && (
                  <div className="form-grid">
                    <label className="field-label">
                      First name
                      <input
                        name="firstName"
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                        autoComplete="given-name"
                        required
                      />
                    </label>
                    <label className="field-label">
                      Last name
                      <input
                        name="lastName"
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                        autoComplete="family-name"
                        required
                      />
                    </label>
                  </div>
                )}
                <label className="field-label">
                  Farm or business name
                  <input
                    name="farmName"
                    value={farmName}
                    onChange={(event) => setFarmName(event.target.value)}
                    maxLength={160}
                    required
                  />
                </label>
                <label className="seller-pickup-toggle">
                  <input
                    type="checkbox"
                    checked={farmGatePickup}
                    onChange={(event) => {
                      setFarmGatePickup(event.target.checked);
                      if (!event.target.checked) {
                        setSavedPickupAddressId("");
                      }
                    }}
                  />
                  <span>
                    <strong>Offer farm-gate pickup</strong>
                    <small>
                      Let buyers collect orders directly from your farm.
                    </small>
                  </span>
                </label>
                {farmGatePickup && (
                  <div className="seller-pickup-fields">
                    {savedPickupAddressId ? (
                      <p className="inline-success" role="status">
                        Pickup address saved. It will be used for your seller
                        profile.
                      </p>
                    ) : (
                      <>
                        <p className="muted-copy">
                          Add the address buyers should use for farm pickup.
                        </p>
                        <label className="field-label">
                          Recipient name
                          <input
                            name="recipient"
                            autoComplete="name"
                            required
                          />
                        </label>
                        <label className="field-label">
                          Phone number
                          <input
                            name="phone"
                            type="tel"
                            autoComplete="tel"
                            placeholder="+2348012345678"
                            required
                          />
                        </label>
                        <label className="field-label">
                          Street address
                          <input
                            name="addressLine1"
                            autoComplete="street-address"
                            required
                          />
                        </label>
                        <div className="form-grid">
                          <label className="field-label">
                            City
                            <input
                              name="city"
                              autoComplete="address-level2"
                              required
                            />
                          </label>
                          <label className="field-label">
                            State
                            <input
                              name="state"
                              autoComplete="address-level1"
                              required
                            />
                          </label>
                        </div>
                        <label className="field-label">
                          Local government area
                          <input name="lga" required />
                        </label>
                      </>
                    )}
                  </div>
                )}
                {applicationError && (
                  <p className="inline-error" role="alert">
                    {applicationError}
                  </p>
                )}
                {notice && (
                  <p className="inline-success" role="status">
                    {notice}
                  </p>
                )}
                <button
                  type="submit"
                  className="button button-primary full-width"
                  disabled={applicationBusy}
                >
                  {applicationBusy
                    ? "Submitting application…"
                    : "Submit seller application"}
                </button>
              </form>
            </>
          )}
          {session && applicationError && currentApplication && (
            <p className="inline-error" role="alert">
              {applicationError}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
