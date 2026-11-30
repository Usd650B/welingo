export type PersonalPlanId = "payg" | "starter" | "plus" | "pro";
export type PlanId = PersonalPlanId | "business";

export type PlanDefinition = {
  id: PlanId;
  name: string;
  priceUsd: number | null;
  priceLabel: string;
  interval: "month" | "payg" | "custom";
  includedMinutes: number;
  maxGroupParticipants: number;
  recommended?: boolean;
  prioritySupport?: boolean;
  tagline: string;
  features: readonly string[];
};

export type PaygPackage = {
  minutes: number;
  priceUsd: number;
  priceLabel: string;
};

export type BusinessOffering = {
  id: "business";
  name: "Business";
  priceLabel: "Custom pricing";
  description: string;
  ctaLabel: "Talk to sales";
  features: readonly string[];
};

/** New accounts always start with zero purchased translation minutes. */
export const INITIAL_WALLET_SECONDS = 0;

export const PAYG_RATE_PER_MINUTE_USD = 0.15;
export const PAYG_MIN_PURCHASE_USD = 3;
export const PAYG_MAX_PURCHASE_USD = 500;
export const LOW_BALANCE_WARNING_SECONDS = 180; // 3 minutes

/** Single authoritative list of WeLingo Personal monthly subscription plans. */
export const PERSONAL_PLANS: readonly PlanDefinition[] = [
  {
    id: "starter",
    name: "Starter",
    priceUsd: 10,
    priceLabel: "$10",
    interval: "month",
    includedMinutes: 80,
    maxGroupParticipants: 4,
    tagline: "For everyday trips and one-to-one conversations.",
    features: [
      "80 translation minutes per month",
      "One-to-one conversations",
      "Group conversations with up to 4 participants",
    ],
  },
  {
    id: "plus",
    name: "Plus",
    priceUsd: 25,
    priceLabel: "$25",
    interval: "month",
    includedMinutes: 220,
    maxGroupParticipants: 10,
    recommended: true,
    tagline: "For frequent travelers, hosts, and active groups.",
    features: [
      "220 translation minutes per month",
      "One-to-one conversations",
      "Group conversations with up to 10 participants",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceUsd: 50,
    priceLabel: "$50",
    interval: "month",
    includedMinutes: 500,
    maxGroupParticipants: 10,
    prioritySupport: true,
    tagline: "For heavy personal and cross-border communication.",
    features: [
      "500 translation minutes per month",
      "All supported personal conversation features",
      "Priority support",
    ],
  },
] as const;

/** Alias kept for compatibility across components; contains ONLY personal plans. */
export const PLANS = PERSONAL_PLANS;

export const PAYG_PLAN: PlanDefinition = {
  id: "payg",
  name: "Pay As You Go",
  priceUsd: PAYG_RATE_PER_MINUTE_USD,
  priceLabel: "$0.15 / min",
  interval: "payg",
  includedMinutes: 0,
  maxGroupParticipants: 4,
  tagline: "No monthly subscription required · $3 minimum purchase.",
  features: [
    "$0.15 per translation minute",
    "No monthly subscription required",
    "Minimum purchase $3 (20 minutes)",
  ],
};

/** Single authoritative Pay As You Go minute packages. */
export const PAYG_PACKAGES: readonly PaygPackage[] = [
  { minutes: 20, priceUsd: 3, priceLabel: "$3" },
  { minutes: 50, priceUsd: 7.5, priceLabel: "$7.50" },
  { minutes: 100, priceUsd: 15, priceLabel: "$15" },
  { minutes: 200, priceUsd: 30, priceLabel: "$30" },
  { minutes: 500, priceUsd: 75, priceLabel: "$75" },
  { minutes: 1000, priceUsd: 150, priceLabel: "$150" },
] as const;

/** Single authoritative WeLingo Business definition (custom pricing only). */
export const BUSINESS_OFFERING: BusinessOffering = {
  id: "business",
  name: "Business",
  priceLabel: "Custom pricing",
  description:
    "Break language barriers between your business, employees and customers.",
  ctaLabel: "Talk to sales",
  features: [
    "Shared translation minutes",
    "Employee access",
    "Customer communication",
    "Branded business QR codes",
    "Centralized billing",
    "Usage management",
    "Flexible conversation capacity",
    "Dedicated support",
    "Customized solutions",
  ],
} as const;

export const BUSINESS_PLAN_BADGE: PlanDefinition = {
  id: "business",
  name: "Business",
  priceUsd: null,
  priceLabel: "Custom pricing",
  interval: "custom",
  includedMinutes: 0,
  maxGroupParticipants: 25,
  tagline: BUSINESS_OFFERING.description,
  features: BUSINESS_OFFERING.features,
};

export const EMPLOYEE_COUNT_OPTIONS = [
  "1–10 employees",
  "11–50 employees",
  "51–200 employees",
  "201–500 employees",
  "500+ employees",
] as const;

export function getPlan(id: string | null | undefined): PlanDefinition {
  if (id === "business") return BUSINESS_PLAN_BADGE;
  return PERSONAL_PLANS.find((p) => p.id === id) ?? PAYG_PLAN;
}

export function isPersonalPlanId(value: unknown): value is PersonalPlanId {
  return (
    value === "payg" ||
    value === "starter" ||
    value === "plus" ||
    value === "pro"
  );
}

export function isPlanId(value: unknown): value is PlanId {
  return isPersonalPlanId(value) || value === "business";
}

export function dollarsToPaygMinutes(usd: number): number {
  if (!Number.isFinite(usd) || usd < PAYG_MIN_PURCHASE_USD) return 0;
  return Math.floor(
    Math.round(usd * 100) / Math.round(PAYG_RATE_PER_MINUTE_USD * 100)
  );
}

export function formatUsd(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

export function formatMinutes(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  if (mins === 0 && safe > 0) return "< 1 min";
  return `${mins} min`;
}

/**
 * Computes billable translated seconds.
 * - Never charges for untranslated silence (activeSpeechSeconds <= 0 -> 0)
 * - Never charges when no translated stream is generated (same-language direct audio -> 0)
 * - Distinct target language streams share one translation per language group
 */
export function calculateBillableSeconds(
  activeSpeechSeconds: number,
  distinctTranslatedStreams: number
): number {
  if (
    !Number.isFinite(activeSpeechSeconds) ||
    activeSpeechSeconds <= 0 ||
    !Number.isFinite(distinctTranslatedStreams) ||
    distinctTranslatedStreams <= 0
  ) {
    return 0;
  }
  return Math.max(
    1,
    Math.round(activeSpeechSeconds * Math.floor(distinctTranslatedStreams))
  );
}
