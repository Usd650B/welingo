import { arePaymentsEnabled, isTestingMode } from "./app-mode";

/**
 * Central startup & runtime environment validation.
 * - Exclusive AI provider: OpenAI Realtime API (`OPENAI_API_KEY`).
 * - Never invents credentials or exposes server secrets via NEXT_PUBLIC_*.
 * - Reports exact missing variables per subsystem so unconfigured integrations
 *   fail transparently with clear operator setup errors.
 */

export type SubsystemStatus = {
  configured: boolean;
  missing: string[];
};

export type EnvDiagnostics = {
  environment: "development" | "staging" | "production";
  supabase: SubsystemStatus;
  googleAuth: SubsystemStatus;
  livekit: SubsystemStatus;
  worker: SubsystemStatus;
  aiProviders: SubsystemStatus;
  payments: SubsystemStatus & { provider: "flutterwave" | "stripe" | "sandbox" };
  email: SubsystemStatus;
  admin: SubsystemStatus;
  cron: SubsystemStatus;
};

function missingKeys(keys: readonly string[]): string[] {
  return keys.filter((k) => !process.env[k]?.trim());
}

export function getPaymentProviderName(): "flutterwave" | "stripe" | "sandbox" {
  const raw = (process.env.PAYMENT_PROVIDER || "").trim().toLowerCase();
  if (raw === "flutterwave") return "flutterwave";
  if (raw === "stripe") return "stripe";
  if (raw === "sandbox") return "sandbox";
  if (process.env.FLUTTERWAVE_SECRET_KEY) return "flutterwave";
  if (process.env.STRIPE_SECRET_KEY) return "stripe";
  return "sandbox";
}

export function validateServerEnv(): EnvDiagnostics {
  const envName: "development" | "staging" | "production" =
    process.env.WELINGO_ENV === "staging"
      ? "staging"
      : process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL)
      ? "production"
      : "development";

  const supabaseMissing = missingKeys([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const googleAuthMissing = missingKeys([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  ]);

  const livekitMissing = missingKeys([
    "LIVEKIT_URL",
    "LIVEKIT_API_KEY",
    "LIVEKIT_API_SECRET",
  ]);

  const workerMissing = missingKeys(["WORKER_URL", "WORKER_AUTH_SECRET"]);

  // Exclusive AI provider: OpenAI
  const aiMissing = missingKeys(["OPENAI_API_KEY"]);

  const paymentProvider = getPaymentProviderName();
  let paymentMissing: string[] = [];
  const paymentFeatureEnabled = arePaymentsEnabled();
  if (!paymentFeatureEnabled || isTestingMode()) {
    paymentMissing = [];
  } else if (paymentProvider === "sandbox" && process.env.NODE_ENV === "test") {
    paymentMissing = [];
  } else if (paymentProvider === "flutterwave") {
    paymentMissing = missingKeys([
      "FLUTTERWAVE_SECRET_KEY",
      "FLUTTERWAVE_WEBHOOK_HASH",
    ]);
  } else if (paymentProvider === "stripe") {
    paymentMissing = missingKeys([
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]);
  } else {
    paymentMissing = [
      "PAYMENT_PROVIDER (flutterwave or stripe)",
      "FLUTTERWAVE_SECRET_KEY / STRIPE_SECRET_KEY",
      "FLUTTERWAVE_WEBHOOK_HASH / STRIPE_WEBHOOK_SECRET",
    ];
  }

  const emailMissing =
    process.env.EMAIL_WEBHOOK_URL?.trim()
      ? []
      : missingKeys(["RESEND_API_KEY", "EMAIL_FROM"]);

  const adminMissing =
    process.env.ADMIN_ACCESS_TOKEN?.trim() || process.env.ADMIN_EMAILS?.trim()
      ? []
      : ["ADMIN_ACCESS_TOKEN or ADMIN_EMAILS"];

  const cronMissing = missingKeys(["CRON_SECRET"]);

  return {
    environment: envName,
    supabase: { configured: supabaseMissing.length === 0, missing: supabaseMissing },
    googleAuth: {
      configured: googleAuthMissing.length === 0,
      missing: googleAuthMissing,
    },
    livekit: { configured: livekitMissing.length === 0, missing: livekitMissing },
    worker: { configured: workerMissing.length === 0, missing: workerMissing },
    aiProviders: {
      configured: aiMissing.length === 0,
      missing: aiMissing,
    },
    payments: {
      provider: paymentProvider,
      configured: paymentFeatureEnabled && paymentMissing.length === 0,
      missing: paymentMissing,
    },
    email: { configured: emailMissing.length === 0, missing: emailMissing },
    admin: { configured: adminMissing.length === 0, missing: adminMissing },
    cron: { configured: cronMissing.length === 0, missing: cronMissing },
  };
}
