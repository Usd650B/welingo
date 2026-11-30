"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  CreditCard,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import type { PaymentRecord } from "../lib/payments-server";

export function SandboxCheckoutView({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void fetch(
      `/api/payments/status?paymentId=${encodeURIComponent(paymentId)}`,
      { cache: "no-store" }
    )
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        if (data.payment) setPayment(data.payment);
        else setError(data.error || "Payment session not found.");
      })
      .catch(() => {
        if (alive) setError("Could not load checkout session.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [paymentId]);

  async function trigger(outcome: "confirmed" | "failed" | "cancelled") {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/payments/sandbox-trigger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId, outcome }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Checkout simulation failed.");
      }
      if (outcome === "confirmed") {
        router.push(`/payments/success?paymentId=${encodeURIComponent(paymentId)}`);
      } else if (outcome === "failed") {
        router.push(`/payments/failure?paymentId=${encodeURIComponent(paymentId)}`);
      } else {
        router.push(`/payments/cancelled?paymentId=${encodeURIComponent(paymentId)}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-svh flex-col justify-between bg-[var(--bg-main)] px-5 py-8 text-[var(--text-primary)]">
      <header className="mx-auto flex w-full max-w-md items-center justify-between">
        <BrandLogo href="/talk" size="sm" />
        <span className="rounded-full border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-1 text-xs font-medium text-[var(--warning-text)]">
          Sandbox Checkout
        </span>
      </header>

      <main className="mx-auto my-8 w-full max-w-md">
        <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 sm:p-7">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--brand-text)]">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.85} />
            Signed Webhook Verification
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Complete test payment
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            This sandbox checkout sends an HMAC-SHA256 signed webhook to{" "}
            <code>/api/payments/webhook</code>. Minutes are credited only after
            server-side verification.
          </p>

          {loading ? (
            <div className="mt-6 space-y-3">
              <div className="h-24 w-full animate-pulse rounded-2xl bg-[var(--bg-surface)]" />
              <div className="h-12 w-full animate-pulse rounded-full bg-[var(--bg-surface)]" />
            </div>
          ) : error && !payment ? (
            <div className="mt-6 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger-text)]">
              {error}
            </div>
          ) : payment ? (
            <>
              <div className="mt-5 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-5">
                <p className="text-xs text-[var(--text-secondary)]">
                  Order summary
                </p>
                <p className="mt-1 text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
                  ${payment.amountUsd.toFixed(2)}{" "}
                  <span className="text-sm font-normal text-[var(--text-secondary)]">
                    USD
                  </span>
                </p>
                <p className="mt-2 text-xs font-medium text-[var(--brand-text)]">
                  {payment.minutesToCredit.toLocaleString()} translation minutes
                  {payment.planId
                    ? ` · ${payment.planId.toUpperCase()} plan`
                    : " · Pay As You Go"}
                </p>
                <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                  Status:{" "}
                  <strong className="text-[var(--text-primary)]">
                    {payment.status}
                  </strong>
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  className="mt-4 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs font-medium text-[var(--danger-text)]"
                >
                  {error}
                </p>
              )}

              <div className="mt-6 space-y-2.5">
                <button
                  type="button"
                  disabled={busy || payment.status !== "pending"}
                  data-testid="sandbox-pay-confirm"
                  onClick={() => void trigger("confirmed")}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  {busy
                    ? "Processing webhook..."
                    : "Confirm payment (Signed Webhook)"}
                </button>

                <button
                  type="button"
                  disabled={busy || payment.status !== "pending"}
                  data-testid="sandbox-pay-fail"
                  onClick={() => void trigger("failed")}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full border border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 text-sm font-medium text-[var(--danger-text)] transition hover:opacity-90 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" strokeWidth={1.9} />
                  Simulate failed payment
                </button>

                <button
                  type="button"
                  disabled={busy || payment.status !== "pending"}
                  data-testid="sandbox-pay-cancel"
                  onClick={() => void trigger("cancelled")}
                  className="inline-flex min-h-[42px] w-full items-center justify-center rounded-full text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  Cancel payment
                </button>
              </div>
            </>
          ) : null}
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-md items-center justify-between text-xs text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <CreditCard className="h-3.5 w-3.5" />
          Sandbox provider
        </span>
        <Link
          href="/minutes"
          className="font-medium text-[var(--text-primary)] hover:underline"
        >
          Back to Minutes
        </Link>
      </footer>
    </div>
  );
}
