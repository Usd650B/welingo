"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock } from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { BusinessInquiryModal } from "./BusinessInquiryModal";
import { CountdownBadge } from "./landing/CountdownBadge";
import { UserAvatar } from "./UserAvatar";
import type { PublicAppConfig } from "../lib/config";
import type { EarlyAccessRecord, UserProfile } from "../lib/api-client";

export function EarlyAccessDashboardView({
  config,
}: {
  config: PublicAppConfig;
}) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [registration, setRegistration] = useState<EarlyAccessRecord | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [salesOpen, setSalesOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch("/api/early-access", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        if (data.profile) setProfile(data.profile);
        if (data.registration) setRegistration(data.registration);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="min-h-svh bg-[var(--bg-main)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-main)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4 sm:px-6">
          <BrandLogo href="/" size="sm" />
          <div className="flex items-center gap-3">
            <Link
              href="/pricing"
              className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Pricing
            </Link>
            <Link href="/settings" aria-label="Settings">
              <UserAvatar
                name={profile?.displayName || "User"}
                avatarUrl={profile?.avatarUrl}
                size="sm"
              />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-5 py-10 sm:px-6">
        {config.launchDateIso && (
          <CountdownBadge targetIso={config.launchDateIso} />
        )}

        <section className="rounded-3xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <CheckCircle2
              className="h-7 w-7 text-[var(--brand)]"
              strokeWidth={1.85}
            />
            <div>
              <p className="text-xs font-medium text-[var(--brand-text)]">
                Early-access dashboard
              </p>
              <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                {profile?.firstName
                  ? `Welcome, ${profile.firstName}.`
                  : "Welcome to WeLingo."}
              </h1>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)]">
            {loading
              ? "Checking your registration status..."
              : registration
              ? `Your early-access spot for ${registration.email} is confirmed. Registration is free and your wallet begins at 0 translation minutes. Purchases and live voice conversations open once commercial launch is authorized.`
              : "Your free WeLingo account is ready. Commercial purchases and public conversations are disabled during prelaunch."}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2.5 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3.5 py-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--brand)]" />
              Target launch: Jan 1, 2027 ({config.launchTimezone})
            </span>
            <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3.5 py-1.5">
              Balance: 0 min
            </span>
          </div>
        </section>

        <section className="flex flex-col justify-between gap-4 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Deploying WeLingo for a business or hospitality team?
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              WeLingo Business offers custom pricing, shared minutes, and
              branded QR codes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSalesOpen(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            Talk to sales
          </button>
        </section>
      </main>

      <BusinessInquiryModal
        open={salesOpen}
        onClose={() => setSalesOpen(false)}
      />
    </div>
  );
}
