import Link from "next/link";
import { XCircle } from "lucide-react";
import { BrandLogo } from "../../../components/BrandLogo";

export default function PaymentFailurePage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-7 text-center">
        <div className="flex justify-center">
          <BrandLogo href="/talk" size="sm" />
        </div>
        <XCircle
          className="mx-auto mt-7 h-11 w-11 text-[var(--danger)]"
          strokeWidth={1.8}
        />
        <h1 className="mt-4 text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          Payment unsuccessful
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          Your payment could not be completed and no minutes were added to your
          wallet. Please try another payment method or try again.
        </p>
        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <Link
            href="/minutes"
            className="inline-flex min-h-[46px] flex-1 items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            Try again
          </Link>
          <Link
            href="/talk"
            className="inline-flex min-h-[46px] flex-1 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
