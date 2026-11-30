"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { BrandLogo } from "../../../components/BrandLogo";
import { formatMinutes } from "../../../lib/billing";
import type { PaymentRecord } from "../../../lib/payments-server";
import type { UserProfile } from "../../../lib/api-client";

function PaymentSuccessContent() {
  const searchParams = useSearchParams();
  const paymentId =
    searchParams.get("paymentId") || searchParams.get("tx_ref") || "";
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(Boolean(paymentId));

  useEffect(() => {
    if (!paymentId) return;
    let alive = true;
    let attempts = 0;

    async function poll() {
      try {
        const res = await fetch(
          `/api/payments/status?paymentId=${encodeURIComponent(paymentId)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!alive) return;
        if (data.payment) setPayment(data.payment);
        if (data.profile) setProfile(data.profile);
        setLoading(false);
        if (data.payment?.status === "pending" && attempts < 10) {
          attempts++;
          window.setTimeout(() => void poll(), 1500);
        }
      } catch {
        if (alive) setLoading(false);
      }
    }

    void poll();
    return () => {
      alive = false;
    };
  }, [paymentId]);

  const confirmed = payment?.status === "confirmed";

  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-7 text-center">
        <div className="flex justify-center">
          <BrandLogo href="/talk" size="sm" />
        </div>

        <div className="mt-7 flex justify-center">
          {loading || payment?.status === "pending" ? (
            <Loader2 className="h-11 w-11 animate-spin text-[var(--brand)]" />
          ) : confirmed ? (
            <CheckCircle2
              className="h-11 w-11 text-[var(--brand)]"
              strokeWidth={1.8}
            />
          ) : (
            <Clock
              className="h-11 w-11 text-[var(--text-secondary)]"
              strokeWidth={1.8}
            />
          )}
        </div>

        <h1 className="mt-4 text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          {confirmed
            ? "Payment confirmed"
            : payment?.status === "pending"
            ? "Confirming payment..."
            : "Payment status pending"}
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          {confirmed
            ? `${payment.minutesToCredit.toLocaleString()} translation minutes have been added to your WeLingo wallet.`
            : "Minutes are credited automatically as soon as your payment provider confirms settlement via webhook."}
        </p>

        {profile && (
          <div className="mt-5 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-5 py-4">
            <p className="text-xs text-[var(--text-secondary)]">
              Current wallet balance
            </p>
            <p
              data-testid="payment-success-balance"
              className="mt-1 text-2xl font-semibold text-[var(--brand-text)]"
            >
              {formatMinutes(profile.walletSeconds)}
            </p>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <Link
            href="/talk"
            className="inline-flex min-h-[46px] flex-1 items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            Start conversation
          </Link>
          <Link
            href="/minutes"
            className="inline-flex min-h-[46px] flex-1 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            View Minutes
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function PaymentSuccessPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)] text-sm text-[var(--text-secondary)]">
          Checking payment status...
        </div>
      }
    >
      <PaymentSuccessContent />
    </Suspense>
  );
}
