"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Clock } from "lucide-react";
import { formatMinutes, type PlanDefinition } from "../lib/billing";
import type { LaunchStage } from "../lib/config";

export function MinutesWalletCard({
  walletSeconds,
  plan,
  launchStage = "live",
  paymentsEnabled = false,
  loading = false,
  onBuyMinutes,
  onChangePlan,
}: {
  walletSeconds: number;
  plan: PlanDefinition;
  launchStage?: LaunchStage;
  paymentsEnabled?: boolean;
  loading?: boolean;
  onBuyMinutes: () => void;
  onChangePlan: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();

  const subtitle =
    plan.id === "business"
      ? "Shared company wallet · Custom pricing"
      : plan.id === "payg"
      ? "$0.15 per translation minute · Minimum purchase $3"
      : `$${plan.priceUsd}/month · ${plan.includedMinutes.toLocaleString()} min included · Up to ${plan.maxGroupParticipants} in groups`;

  return (
    <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
          <Clock className="h-4 w-4 text-[var(--brand)]" strokeWidth={1.85} />
          Available minutes
        </span>
        <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-0.5 text-xs font-medium text-[var(--brand-text)]">
          {plan.name}
        </span>
      </div>

      {loading ? (
        <div className="mt-4 h-10 w-28 animate-pulse rounded-lg bg-[var(--bg-hover)]" />
      ) : (
        <p
          data-testid="minutes-balance"
          className="mt-4 text-[38px] leading-none font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[42px]"
        >
          {formatMinutes(walletSeconds)}
        </p>
      )}

      <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        {subtitle}
      </p>

      {launchStage === "prelaunch" ? (
        <p className="mt-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
          Prelaunch preview: purchases and subscriptions open once commercial launch is authorized.
        </p>
      ) : paymentsEnabled ? (
        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
            onClick={onBuyMinutes}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--brand)] px-4 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            Buy minutes
          </motion.button>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
            onClick={onChangePlan}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            Change plan
          </motion.button>
        </div>
      ) : (
        <p className="mt-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
          Payments are paused while WeLingo tests live voice translation.
        </p>
      )}
    </section>
  );
}
