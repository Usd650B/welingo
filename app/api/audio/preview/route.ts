import { z } from "zod";
import { getLanguage, isLanguageCode } from "../../../../lib/languages";
import { checkRateLimit } from "../../../../lib/rooms-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PreviewSchema = z.object({
  language: z.string().refine(isLanguageCode, "Unsupported language."),
  voice: z.enum(["natural", "warm", "clear"]).default("natural"),
  speed: z.number().min(0.75).max(1.5).default(1),
});

async function checkPreviewRate(req: Request): Promise<boolean> {
  const ip =
    req.headers.get("x-vercel-forwarded-for") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local";
  try {
    await checkRateLimit(`preview:${ip}`, 20);
    return true;
  } catch {
    return false;
  }
}

/**
 * OpenAI-only voice preview metadata endpoint.
 * Legacy Azure Speech and deprecated `gpt-4o-mini-tts` / `tts-1` routes have
 * been removed in favor of OpenAI Realtime Voice (`gpt-realtime-translate`
 * built-in voice & `gpt-realtime-2.1` Realtime voices).
 */
export async function POST(request: Request) {
  if (!(await checkPreviewRate(request))) {
    return Response.json(
      { error: "Too many preview requests. Try again shortly." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 512) {
      return Response.json({ error: "Request too large." }, { status: 413 });
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = PreviewSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid language, voice, or speed parameter." },
      { status: 400 }
    );
  }

  const lang = getLanguage(parsed.data.language);
  return Response.json(
    {
      available: false,
      provider: "openai",
      language: lang.code,
      sampleGreeting: lang.sampleGreeting,
      reason:
        "Live voice translation uses OpenAI Realtime Audio directly during active conversations without separate legacy TTS calls.",
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
