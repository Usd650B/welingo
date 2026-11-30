import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo } from "../../components/BrandLogo";

export const metadata: Metadata = {
  title: "Support",
  description:
    "Help and guidance for WeLingo voice conversations, earphones, and minutes.",
};

export default function SupportPage() {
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
          Support
        </h1>

        <section className="space-y-4 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Best audio experience
            </h2>
            <p className="mt-1">
              Wear ordinary wired earphones, AirPods, or Bluetooth headphones so
              translated speech plays cleanly into your ears without echoing
              back into your microphone.
            </p>
          </div>

          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Minutes &amp; Sponsorship
            </h2>
            <p className="mt-1">
              Manage your translation minutes or switch plans anytime in{" "}
              <Link
                href="/minutes"
                className="font-medium text-[var(--brand-text)] underline"
              >
                My minutes
              </Link>
              . For shared company wallets and branded business QR codes, open
              the Business sales inquiry form on the{" "}
              <Link
                href="/pricing"
                className="font-medium text-[var(--brand-text)] underline"
              >
                Pricing page
              </Link>
              .
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
