"use client";

import Link from "next/link";
import { Building2, Check, Info } from "lucide-react";
import {
  BUSINESS_OFFERING,
  PAYG_MIN_PURCHASE_USD,
  PAYG_PACKAGES,
  PAYG_RATE_PER_MINUTE_USD,
  PERSONAL_PLANS,
} from "../../lib/billing";
import type { LaunchStage } from "../../lib/config";

function effectiveRateLabel(priceUsd: number, minutes: number): string {
  const perMin = priceUsd / minutes;
  return `$${perMin.toFixed(3).replace(/0$/, "")} / min`;
}

export function PricingSection({
  launchStage,
  onPrimaryAction,
  onTalkToSales,
}: {
  launchStage: LaunchStage;
  onPrimaryAction: () => void;
  onTalkToSales: () => void;
}) {
  const isPrelaunch = launchStage === "prelaunch";

  return (
    <section
      id="pricing"
      className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        {/* Heading */}
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
            Pricing
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
            Simple pricing. Meaningful conversations.
          </h2>
          <p className="mt-3.5 text-base leading-relaxed text-[var(--text-secondary)]">
            Choose a subscription or purchase translation minutes whenever you
            need them.
          </p>
          <p className="mt-4 inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
            Registration is free. Translation requires purchased minutes or an
            active subscription.
          </p>
        </div>

        {/* WeLingo Personal Plans */}
        <div className="mt-12">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              WeLingo Personal
            </h3>
            {isPrelaunch && (
              <span className="text-xs text-[var(--text-secondary)]">
                Informational pricing · Purchases open at launch
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {PERSONAL_PLANS.map((plan) => (
              <div
                key={plan.id}
                data-testid={`pricing-card-${plan.id}`}
                className={`flex flex-col justify-between rounded-3xl border p-6 transition sm:p-7 ${
                  plan.recommended
                    ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-main)]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-lg font-semibold text-[var(--text-primary)]">
                      {plan.name}
                    </h4>
                    {plan.recommended && (
                      <span className="rounded-full bg-[var(--brand)] px-3 py-0.5 text-xs font-medium text-[var(--brand-fg)]">
                        Recommended
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex items-baseline gap-1.5">
                    <span className="text-4xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
                      {plan.priceLabel}
                    </span>
                    <span className="text-sm text-[var(--text-secondary)]">
                      / month
                    </span>
                  </div>

                  {plan.priceUsd !== null && plan.includedMinutes > 0 && (
                    <p className="mt-1.5 text-xs font-medium text-[var(--brand-text)]">
                      {effectiveRateLabel(plan.priceUsd, plan.includedMinutes)} ·{" "}
                      {plan.includedMinutes} minutes included
                    </p>
                  )}

                  <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                    {plan.tagline}
                  </p>

                  <ul className="mt-6 space-y-3 border-t border-[var(--border-subtle)] pt-5 text-sm text-[var(--text-primary)]">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]"
                          strokeWidth={2.1}
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {isPrelaunch ? (
                  <button
                    type="button"
                    onClick={onPrimaryAction}
                    className={`mt-7 inline-flex min-h-[46px] w-full items-center justify-center rounded-full px-4 text-sm font-medium transition ${
                      plan.recommended
                        ? "bg-[var(--brand)] text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    Get early access
                  </button>
                ) : (
                  <Link
                    href="/minutes"
                    className={`mt-7 inline-flex min-h-[46px] w-full items-center justify-center rounded-full px-4 text-sm font-medium transition ${
                      plan.recommended
                        ? "bg-[var(--brand)] text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    Choose {plan.name}
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Dedicated Pay As You Go Section */}
        <div
          data-testid="pricing-payg-section"
          className="mt-8 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 sm:p-8"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <span className="inline-flex rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 text-xs font-medium text-[var(--brand-text)]">
                No monthly subscription required
              </span>
              <h3 className="mt-3 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)] sm:text-2xl">
                WeLingo Pay As You Go
              </h3>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                ${PAYG_RATE_PER_MINUTE_USD.toFixed(2)} per translation minute ·
                Minimum purchase ${PAYG_MIN_PURCHASE_USD}.
              </p>
            </div>

            {isPrelaunch ? (
              <button
                type="button"
                onClick={onPrimaryAction}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
              >
                Get early access
              </button>
            ) : (
              <Link
                href="/minutes"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
              >
                Buy translation minutes
              </Link>
            )}
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {PAYG_PACKAGES.map((pkg) =>
              isPrelaunch ? (
                <button
                  key={pkg.minutes}
                  type="button"
                  onClick={onPrimaryAction}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-center transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)]"
                >
                  <p className="text-lg font-semibold text-[var(--text-primary)]">
                    {pkg.priceLabel}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {pkg.minutes.toLocaleString()} minutes
                  </p>
                </button>
              ) : (
                <Link
                  key={pkg.minutes}
                  href="/minutes"
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-center transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)]"
                >
                  <p className="text-lg font-semibold text-[var(--text-primary)]">
                    {pkg.priceLabel}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {pkg.minutes.toLocaleString()} minutes
                  </p>
                </Link>
              )
            )}
          </div>
        </div>

        {/* WeLingo Business — Custom Pricing */}
        <div
          data-testid="pricing-business-card"
          className="mt-8 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 sm:p-8 lg:p-10"
        >
          <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 text-xs font-medium text-[var(--brand-text)]">
                <Building2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                WeLingo Business
              </span>
              <h3 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
                {BUSINESS_OFFERING.priceLabel}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                {BUSINESS_OFFERING.description}
              </p>

              <button
                type="button"
                onClick={onTalkToSales}
                data-testid="pricing-talk-to-sales"
                className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center rounded-full bg-[var(--brand)] px-6 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:w-auto"
              >
                {BUSINESS_OFFERING.ctaLabel}
              </button>
            </div>

            <div className="lg:col-span-7">
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {BUSINESS_OFFERING.features.map((feat) => (
                  <li
                    key={feat}
                    className="flex items-start gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-sm text-[var(--text-primary)]"
                  >
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]"
                      strokeWidth={2.1}
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Transparent Metering Note */}
        <p className="mx-auto mt-6 flex max-w-3xl items-start gap-2.5 text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]"
            strokeWidth={1.8}
          />
          <span>
            A translation minute represents metered translated audio usage on
            our server. Silence and original audio that does not require
            translation are never charged. Group conversations with multiple
            target languages may consume multiple translation streams.
          </span>
        </p>
      </div>
    </section>
  );
}
