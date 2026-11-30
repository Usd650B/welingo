"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { Building2, Check, ExternalLink, Info, Plus } from "lucide-react";
import { AppShell } from "./AppShell";
import { BusinessInquiryModal } from "./BusinessInquiryModal";
import { MinutesWalletCard } from "./MinutesWalletCard";
import {
  BUSINESS_OFFERING,
  getPlan,
  PAYG_MAX_PURCHASE_USD,
  PAYG_MIN_PURCHASE_USD,
  PAYG_PACKAGES,
  PAYG_RATE_PER_MINUTE_USD,
  PERSONAL_PLANS,
  type PersonalPlanId,
} from "../lib/billing";
import type { LaunchStage } from "../lib/config";
import type { PaymentRecord } from "../lib/payments-server";
import type { UserProfile, WalletTransaction } from "../lib/api-client";

export function MinutesView() {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const buyRef = useRef<HTMLElement>(null);
  const planRef = useRef<HTMLElement>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [launchStage, setLaunchStage] = useState<LaunchStage>("live");
  const [paymentProvider, setPaymentProvider] = useState<string>("sandbox");
  const [paymentsConfigured, setPaymentsConfigured] = useState(true);
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [testingMode, setTestingMode] = useState(false);
  const [testerAccess, setTesterAccess] = useState(false);
  const [customUsd, setCustomUsd] = useState("7.50");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [salesOpen, setSalesOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch("/api/billing", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        if (data.profile) setProfile(data.profile);
        setTestingMode(data.testingMode === true);
        setTesterAccess(data.testerAccess === true);
        if (Array.isArray(data.transactions)) setTransactions(data.transactions);
        if (Array.isArray(data.payments)) setPayments(data.payments);
        if (data.launchStage === "prelaunch" || data.launchStage === "live") {
          setLaunchStage(data.launchStage);
        }
        if (typeof data.paymentProvider === "string") {
          setPaymentProvider(data.paymentProvider);
        }
        if (typeof data.paymentsConfigured === "boolean") {
          setPaymentsConfigured(data.paymentsConfigured);
        }
        setPaymentsEnabled(data.paymentsEnabled === true);
      })
      .catch(() => {
        if (alive) setError("Could not load minutes balance.");
      });
    return () => {
      alive = false;
    };
  }, []);

  async function startCheckout(
    payload:
      | { kind: "payg_minutes"; amountUsd: number }
      | { kind: "subscription_initial"; planId: PersonalPlanId }
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data.error || "Could not start checkout.");
      }

      const targetUrl = String(data.checkoutUrl);
      if (targetUrl.startsWith(window.location.origin)) {
        router.push(targetUrl.slice(window.location.origin.length));
      } else if (targetUrl.startsWith("/")) {
        router.push(targetUrl);
      } else {
        window.location.assign(targetUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment initiation failed.");
      setBusy(false);
    }
  }

  async function cancelSubscription() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "cancel_subscription" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not cancel plan.");
      setProfile(data.profile);
      setTransactions(data.transactions);
      setMessage(
        "Subscription cancelled. Your remaining purchased minutes stay available on Pay As You Go."
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not cancel subscription."
      );
    } finally {
      setBusy(false);
    }
  }

  const activePlan = getPlan(profile?.planId);
  const isPrelaunch = launchStage === "prelaunch";
  const checkoutDisabled =
    busy || isPrelaunch || !paymentsConfigured || !paymentsEnabled;

  return (
    <>
      <AppShell title="My minutes" profile={profile} maxWidth="max-w-5xl">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="space-y-8"
        >
          <div className="border-b border-[var(--border-subtle)] pb-4">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
              My minutes &amp; plans
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {testingMode
                ? "Payments are paused while authorized testers validate live voice translation."
                : "Registration is free. Translation requires purchased minutes or an active subscription."}
            </p>
          </div>

          {message && (
            <p
              role="status"
              className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-sm font-medium text-[var(--brand-text)]"
            >
              {message}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-sm font-medium text-[var(--danger-text)]"
            >
              {error}
            </p>
          )}

          {/* Top Row: Wallet Summary + Pay As You Go */}
          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <MinutesWalletCard
                walletSeconds={profile?.walletSeconds ?? 0}
                plan={activePlan}
                launchStage={launchStage}
                paymentsEnabled={paymentsEnabled}
                loading={!profile}
                onBuyMinutes={() =>
                  buyRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  })
                }
                onChangePlan={() =>
                  planRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  })
                }
              />
            </div>

            <section
              ref={buyRef}
              hidden={!paymentsEnabled}
              className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6 lg:col-span-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Pay As You Go
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    No monthly subscription · Minimum purchase $
                    {PAYG_MIN_PURCHASE_USD}.
                  </p>
                </div>
                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)]">
                  ${PAYG_RATE_PER_MINUTE_USD.toFixed(2)} / min
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {PAYG_PACKAGES.map((pkg) => (
                  <motion.button
                    key={pkg.minutes}
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                    disabled={checkoutDisabled}
                    onClick={() =>
                      void startCheckout({
                        kind: "payg_minutes",
                        amountUsd: pkg.priceUsd,
                      })
                    }
                    className="flex min-h-[66px] flex-col items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-center transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="text-base font-semibold text-[var(--text-primary)]">
                      {pkg.priceLabel}
                    </span>
                    <span className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {pkg.minutes.toLocaleString()} min
                    </span>
                  </motion.button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(customUsd);
                  if (Number.isFinite(parsed)) {
                    void startCheckout({
                      kind: "payg_minutes",
                      amountUsd: parsed,
                    });
                  }
                }}
                className="mt-4 flex flex-col gap-2.5 sm:flex-row"
              >
                <input
                  type="number"
                  min={PAYG_MIN_PURCHASE_USD}
                  max={PAYG_MAX_PURCHASE_USD}
                  step="0.50"
                  disabled={checkoutDisabled}
                  value={customUsd}
                  onChange={(e) => setCustomUsd(e.target.value)}
                  aria-label="Custom USD amount"
                  className="min-h-[44px] flex-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={checkoutDisabled}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  {isPrelaunch
                    ? "Opens at launch"
                    : busy
                    ? "Redirecting..."
                    : "Checkout"}
                </button>
              </form>

              <p className="mt-3 text-[11px] text-[var(--text-muted)]">
                {!paymentsConfigured
                  ? "Live payment credentials are not configured yet."
                  : paymentProvider === "sandbox"
                  ? "Sandbox checkout active: minutes are credited only after verified webhook confirmation."
                  : `Secured hosted checkout via ${
                      paymentProvider === "flutterwave"
                        ? "Flutterwave (Visa, Mastercard & Mobile Money)"
                        : "Stripe"
                    }.`}
              </p>
            </section>
          </div>

          {/* WeLingo Personal Plans */}
          <section ref={planRef} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  WeLingo Personal
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Monthly translation minute subscriptions.
                </p>
              </div>
              {activePlan.id !== "payg" &&
                activePlan.id !== "business" &&
                !isPrelaunch && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void cancelSubscription()}
                    className="min-h-[40px] text-xs font-medium text-[var(--danger-text)] hover:underline"
                  >
                    Cancel subscription
                  </button>
                )}
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {PERSONAL_PLANS.map((plan) => {
                const current = activePlan.id === plan.id;
                const highlight = current || plan.recommended;
                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col justify-between rounded-3xl border p-6 transition ${
                      highlight
                        ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-main)]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-base font-semibold text-[var(--text-primary)]">
                          {plan.name}
                        </strong>
                        {plan.recommended && (
                          <span className="rounded-full bg-[var(--brand)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--brand-fg)]">
                            Recommended
                          </span>
                        )}
                      </div>

                      <div className="mt-3 flex items-baseline gap-1">
                        <span className="text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
                          {plan.priceLabel}
                        </span>
                        <span className="text-xs text-[var(--text-secondary)]">
                          / month
                        </span>
                      </div>

                      <p className="mt-2 text-xs text-[var(--text-secondary)]">
                        {plan.tagline}
                      </p>

                      <ul className="mt-5 space-y-2.5 border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-primary)]">
                        {plan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2">
                            <Check
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brand)]"
                              strokeWidth={2.2}
                            />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={checkoutDisabled || current}
                      onClick={() =>
                        void startCheckout({
                          kind: "subscription_initial",
                          planId: plan.id as PersonalPlanId,
                        })
                      }
                      className={`mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium transition ${
                        current
                          ? "border border-[var(--brand-border)] bg-[var(--bg-main)] text-[var(--brand-text)]"
                          : plan.recommended
                          ? "bg-[var(--brand)] text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      } disabled:cursor-not-allowed disabled:opacity-55`}
                    >
                      {current ? (
                        <>
                          <Check className="h-4 w-4" strokeWidth={2.1} />
                          Active plan
                        </>
                      ) : isPrelaunch ? (
                        "Available at launch"
                      ) : !paymentsEnabled ? (
                        "Payments paused"
                      ) : (
                        <>
                          Choose {plan.name}
                          <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* WeLingo Business — Custom Pricing */}
          <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="max-w-xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 text-xs font-medium text-[var(--brand-text)]">
                  <Building2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                  WeLingo Business
                </span>
                <h2 className="mt-3 text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  {BUSINESS_OFFERING.priceLabel}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {BUSINESS_OFFERING.description}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {BUSINESS_OFFERING.features.slice(0, 6).map((item) => (
                    <span
                      key={item}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-1 text-xs text-[var(--text-secondary)]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSalesOpen(true)}
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--brand)] px-6 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
              >
                {BUSINESS_OFFERING.ctaLabel}
              </button>
            </div>
          </section>

          {testingMode && (
            <p
              role="status"
              className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-sm text-[var(--text-secondary)]"
            >
              {testerAccess
                ? "Your authorized tester access enables real translation without wallet debits. Usage and provider costs are recorded; each test conversation is limited by the server."
                : "Translation testing is restricted to accounts on the server-side tester allowlist."}
            </p>
          )}

          {/* Transparent Metering Note */}
          <p className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.8}
            />
            <span>
              A translation minute represents metered translated audio usage.
              Participants use their personal balances by default, or may
              explicitly sponsor another participant using purchased minutes.
              Silence and original audio that does not require translation are
              never charged.
            </span>
          </p>

          {/* Payment History */}
          <section className="border-t border-[var(--border-subtle)] pt-5">
            <h2 className="text-xs font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
              Payment history
            </h2>

            {payments.length === 0 && transactions.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--text-muted)]">
                No purchases yet.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {payments.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[var(--text-primary)]">
                        {p.kind === "payg_minutes"
                          ? `Pay As You Go (${p.minutesToCredit} min)`
                          : `${getPlan(p.planId).name} plan (${p.minutesToCredit} min)`}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {new Date(p.createdAt).toLocaleString()} · {p.provider} ·{" "}
                        <span
                          className={
                            p.status === "confirmed"
                              ? "font-medium text-[var(--brand-text)]"
                              : p.status === "failed"
                              ? "font-medium text-[var(--danger-text)]"
                              : "font-medium text-[var(--warning-text)]"
                          }
                        >
                          {p.status}
                        </span>
                      </p>
                    </div>
                    <span className="font-semibold text-[var(--text-primary)]">
                      ${p.amountUsd.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </motion.div>
      </AppShell>

      <BusinessInquiryModal
        open={salesOpen}
        onClose={() => setSalesOpen(false)}
      />
    </>
  );
}
