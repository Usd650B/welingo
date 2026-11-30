import { z } from "zod";
import {
  authJson,
  finalizeSupabaseUserSession,
  getSupabaseAuthEnv,
  isAllowedOrigin,
  type SupabaseAuthUser,
} from "../../../../lib/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Binds a verified Supabase Auth session (Google OAuth or email code) to the
 * WeLingo HttpOnly session cookie.
 *
 * The access token is NEVER trusted directly: it is verified against Supabase
 * Auth (`/auth/v1/user`) before any session is created.
 */

const BodySchema = z
  .object({
    accessToken: z.string().min(20).max(8192),
    refreshToken: z.string().min(1).max(1024),
    next: z.string().max(512).optional(),
    intent: z.enum(["early-access"]).optional(),
  })
  .strict();

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) {
    return authJson({ error: "Invalid request origin." }, 403);
  }

  const env = getSupabaseAuthEnv();
  if (!env) {
    return authJson({ error: "Sign-in is not available right now." }, 503);
  }

  const raw = await request.text();
  if (raw.length > 12_000) {
    return authJson({ error: "Request too large." }, 413);
  }

  let parsed: z.infer<typeof BodySchema>;
  try {
    const result = BodySchema.safeParse(JSON.parse(raw));
    if (!result.success) return authJson({ error: "Invalid sign-in request." }, 400);
    parsed = result.data;
  } catch {
    return authJson({ error: "Invalid sign-in request." }, 400);
  }

  let user: SupabaseAuthUser;
  try {
    const res = await fetch(`${env.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: env.anon, Authorization: `Bearer ${parsed.accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return authJson({ error: "Your sign-in link has expired. Please try again." }, 401);
    }
    user = (await res.json()) as SupabaseAuthUser;
  } catch {
    return authJson(
      { error: "We couldn't reach the sign-in service. Please try again." },
      502
    );
  }

  const finalized = await finalizeSupabaseUserSession({
    request,
    user,
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    next: parsed.next,
    intent: parsed.intent,
  });

  if (!finalized.ok) {
    return authJson({ error: finalized.error }, finalized.status);
  }

  return authJson({ redirectTo: finalized.redirectTo }, 200, {
    "Set-Cookie": finalized.cookie,
  });
}
