import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo } from "../../components/BrandLogo";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How WeLingo handles audio, profile identity, and privacy.",
};

export default function PrivacyPage() {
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
          Privacy Policy
        </h1>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          WeLingo is designed for live multilingual voice conversations with
          minimal personal data collection.
        </p>

        <section className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Voice &amp; Translation Data
          </h2>
          <p>
            Speech audio is processed in real time solely to synthesize
            translated audio for connected conversation participants. WeLingo
            does not display or persist user conversation transcripts.
          </p>

          <h2 className="pt-3 text-base font-semibold text-[var(--text-primary)]">
            Account &amp; Guest Identity
          </h2>
          <p>
            When you register or sign in, WeLingo stores your user ID, display
            name, email address, profile photo, preferred language, and
            purchased minute balance. Guests joining through a QR code do not
            need to provide an email address or phone number.
          </p>

          <h2 className="pt-3 text-base font-semibold text-[var(--text-primary)]">
            Account Deletion
          </h2>
          <p>
            You can update your display name or delete your account at any time
            from Settings.
          </p>
        </section>
      </main>
    </div>
  );
}
