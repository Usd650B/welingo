import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandLogo } from "../../../components/BrandLogo";

export default function PaymentCancelledPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-7 text-center">
        <div className="flex justify-center">
          <BrandLogo href="/talk" size="sm" />
        </div>
        <h1 className="mt-7 text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          Payment cancelled
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          You cancelled checkout before completion. Your wallet balance has not
          changed.
        </p>
        <Link
          href="/minutes"
          className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          Return to Minutes
        </Link>
      </div>
    </div>
  );
}
