import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo } from "../../components/BrandLogo";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "WeLingo terms covering free registration, paid translation minutes, and acceptable use.",
};

export default function TermsPage() {
  return (
    <div className="min-h-svh bg-[var(--bg-main)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-main)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4 sm:px-6">
          <BrandLogo href="/" size="sm" />
          <Link
            href="/"
            className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Back to WeLingo
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-5 py-12 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
          Terms of Service
        </h1>

        <section className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Free Registration &amp; Paid Translation
          </h2>
          <p>
            Creating a WeLingo account is free. Live voice translation requires
            purchased Pay As You Go minutes ($0.15/minute, $3 minimum), an
            active Personal subscription (Starter, Plus, or Pro), or an
            explicitly sponsored Personal or Business conversation wallet.
          </p>

          <h2 className="pt-3 text-base font-semibold text-[var(--text-primary)]">
            Usage Metering
          </h2>
          <p>
            A translation minute represents metered translated audio usage on
            our servers. Silence and same-language original audio that does not
            require translation are not charged. Group conversations with
            multiple target languages may consume multiple translation streams.
          </p>

          <h2 className="pt-3 text-base font-semibold text-[var(--text-primary)]">
            Fair Use
          </h2>
          <p>
            Personal accounts support one active conversation at a time.
            Organizations requiring shared company minutes, employee access, or
            higher capacity should request a custom WeLingo Business arrangement
            through Sales.
          </p>
        </section>
      </main>
    </div>
  );
}
