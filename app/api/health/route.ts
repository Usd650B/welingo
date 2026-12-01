import { getPublicConfigAsync, loadAppSettings } from "../../../lib/config";
import { validateServerEnv } from "../../../lib/env";
import { getDeploymentMode, arePaymentsEnabled } from "../../../lib/app-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TranslationAvailability = {
  available: boolean;
  message: string | null;
};

async function checkTranslationAvailability(
  liveMode: boolean,
  emergencyShutdown: boolean
): Promise<TranslationAvailability> {
  if (emergencyShutdown) {
    return {
      available: false,
      message: "Translation is temporarily paused. Please try again later.",
    };
  }
  if (!liveMode) {
    return {
      available: false,
      message: "Real-time translation is not configured for this deployment.",
    };
  }

  const workerUrl = process.env.WORKER_URL?.replace(/\/$/, "");
  if (!workerUrl) {
    return {
      available: false,
      message: "The translation service is temporarily offline. Please try again shortly.",
    };
  }

  try {
    const response = await fetch(`${workerUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Worker health returned ${response.status}`);
    const status = (await response.json()) as {
      ready?: boolean;
      openAIBudget?: { remainingUsd?: number };
    };
    if (!status.ready) {
      return {
        available: false,
        message: "The translation service is temporarily offline. Please try again shortly.",
      };
    }
    if (
      typeof status.openAIBudget?.remainingUsd === "number" &&
      status.openAIBudget.remainingUsd <
        (Number(process.env.OPENAI_TURN_RESERVATION_USD) || 0.3)
    ) {
      return {
        available: false,
        message: "Translation is paused because today's AI usage limit has been reached. Please try again tomorrow.",
      };
    }
    return { available: true, message: null };
  } catch (error) {
    console.warn("Translation worker health check failed.", error);
    return {
      available: false,
      message: "The translation service is temporarily offline. Please try again shortly.",
    };
  }
}

async function checkSupabaseConnection(): Promise<{
  connected: boolean;
  plansSeeded: number;
}> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { connected: false, plansSeeded: 0 };

  try {
    const res = await fetch(`${url}/rest/v1/subscription_plans?select=id`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { connected: false, plansSeeded: 0 };
    const rows = (await res.json()) as unknown[];
    return {
      connected: true,
      plansSeeded: Array.isArray(rows) ? rows.length : 0,
    };
  } catch {
    return { connected: false, plansSeeded: 0 };
  }
}

export async function GET() {
  const [cfg, settings] = await Promise.all([
    getPublicConfigAsync(),
    loadAppSettings(),
  ]);
  const env = validateServerEnv();
  const [dbCheck, translationAvailability] = await Promise.all([
    env.supabase.configured
      ? checkSupabaseConnection()
      : Promise.resolve({ connected: false, plansSeeded: 0 }),
    checkTranslationAvailability(
      cfg.mode === "live" && env.livekit.configured && env.aiProviders.configured,
      settings.emergencyTranslationShutdown
    ),
  ]);

  return Response.json(
    {
      ok: env.supabase.configured ? dbCheck.connected : true,
      service: "welingo-web",
      environment: env.environment,
      deploymentMode: getDeploymentMode(),
      paymentsEnabled: arePaymentsEnabled() && env.payments.configured,
      translationAvailability,
      mode: cfg.mode,
      appMode: cfg.appMode,
      emergencyTranslationShutdown: settings.emergencyTranslationShutdown,
      subsystems: {
        supabase: env.supabase.configured,
        supabaseConnected: dbCheck.connected,
        plansSeeded: dbCheck.plansSeeded,
        googleAuth: cfg.hasGoogleAuth,
        livekit: env.livekit.configured,
        worker: env.worker.configured,
        aiProviders: env.aiProviders.configured,
        payments: {
          provider: env.payments.provider,
          configured: env.payments.configured,
        },
        email: env.email.configured,
      },
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
