import { z } from "zod";
import { loadAppSettings } from "../../../../lib/config";
import { isLanguageCode } from "../../../../lib/languages";
import {
  defaultTranslationProvider,
  getOpenAIModelsFromEnv,
} from "../../../../lib/translation-provider";
import { authorizeAdmin } from "../../../../lib/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QaRequestSchema = z.object({
  sourceLanguage: z.string().trim().refine(isLanguageCode, "Unsupported source language."),
  targetLanguage: z.string().trim().refine(isLanguageCode, "Unsupported target language."),
  phrase: z.string().trim().max(500).optional(),
  probeWorker: z.boolean().optional().default(true),
  allowFallbackProbe: z.boolean().optional().default(false),
  preferQualityFallback: z.boolean().optional().default(false),
});

/**
 * Internal Translation Engine QA Evaluation Endpoint (Admin-only).
 * - Resolves exact OpenAI routing decision (`gpt-realtime-translate` vs fallback 2.1 vs unavailable).
 * - When `WORKER_URL` & `WORKER_AUTH_SECRET` are configured, triggers live OpenAI
 *   WebSocket handshake & latency verification on the persistent Node media worker.
 * - Never fabricates passing results when credentials or worker are missing.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const auth = await authorizeAdmin(request);
  if (!auth.authorized) {
    return Response.json(
      { error: "Admin authorization required." },
      { status: 403, headers }
    );
  }

  let parsed: z.infer<typeof QaRequestSchema>;
  try {
    const body = await request.json();
    const res = QaRequestSchema.safeParse(body);
    if (!res.success) {
      return Response.json(
        { error: res.error.issues[0]?.message || "Invalid QA request." },
        { status: 400, headers }
      );
    }
    parsed = res.data;
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400, headers });
  }

  const settings = await loadAppSettings(true);
  const envModels = getOpenAIModelsFromEnv();
  const route = defaultTranslationProvider.resolveRoute({
    sourceLanguage: parsed.sourceLanguage,
    targetLanguage: parsed.targetLanguage,
    config: {
      ...envModels,
      fallbackEnabled: settings.fallbackEnabled,
      enabledModels: settings.enabledModels,
      disabledDirections: settings.disabledDirections,
      enabledLanguages: settings.enabledLanguages,
      validatedFallbackLanguages: settings.validatedFallbackLanguages,
    },
  });

  const workerUrl = process.env.WORKER_URL?.trim();
  const workerSecret = process.env.WORKER_AUTH_SECRET?.trim();
  let workerProbe: Record<string, unknown> | null = null;

  if (parsed.probeWorker && workerUrl && workerSecret) {
    try {
      const wRes = await fetch(new URL("/qa/evaluate", workerUrl), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${workerSecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sourceLanguage: parsed.sourceLanguage,
          targetLanguage: parsed.targetLanguage,
          phrase: parsed.phrase,
          allowFallbackProbe: parsed.allowFallbackProbe,
          preferQualityFallback: parsed.preferQualityFallback,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      });
      workerProbe = (await wRes.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
    } catch (err) {
      workerProbe = {
        ok: false,
        status: "worker_unreachable",
        message:
          err instanceof Error
            ? err.message
            : "Persistent Node audio worker could not be reached.",
      };
    }
  }

  const missing: string[] = [];
  if (!process.env.OPENAI_API_KEY?.trim()) missing.push("OPENAI_API_KEY");
  if (!workerUrl) missing.push("WORKER_URL");
  if (!workerSecret) missing.push("WORKER_AUTH_SECRET");

  return Response.json(
    {
      route,
      workerProbe,
      readyForLiveAudioTest: missing.length === 0,
      missing,
      requiresBilingualHumanEvaluation:
        parsed.sourceLanguage === "sw" ||
        parsed.targetLanguage === "sw" ||
        parsed.targetLanguage === "ar",
    },
    { status: 200, headers }
  );
}
