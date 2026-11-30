import { getPublicConfigAsync, loadAppSettings } from "../../../lib/config";
import { validateServerEnv } from "../../../lib/env";
import { getDeploymentMode, arePaymentsEnabled } from "../../../lib/app-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const dbCheck = env.supabase.configured
    ? await checkSupabaseConnection()
    : { connected: false, plansSeeded: 0 };

  return Response.json(
    {
      ok: env.supabase.configured ? dbCheck.connected : true,
      service: "welingo-web",
      environment: env.environment,
      deploymentMode: getDeploymentMode(),
      paymentsEnabled: arePaymentsEnabled() && env.payments.configured,
      mode: cfg.mode,
      appMode: settings.appMode,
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
