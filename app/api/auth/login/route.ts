import { z } from "zod";
import {
  authJson,
  checkAuthRateLimitAsync,
  finalizeSupabaseUserSession,
  getClientIp,
  getSupabaseAuthEnv,
  isAllowedOrigin,
  supabasePasswordGrant,
} from "../../../../lib/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Signs in an existing Supabase Auth user with email + password and binds an
 * HttpOnly WeLingo session cookie. Uses zero SMTP emails and never hits
 * Supabase's hourly email-delivery cap.
 */

const LoginSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(1).max(128),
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

  const ip = getClientIp(request);
  const ipLimit = await checkAuthRateLimitAsync(`login:ip:${ip}`, 20);
  if (!ipLimit.allowed) {
    return authJson(
      {
        error: `Too many sign-in attempts. Please wait ${ipLimit.retryAfterSeconds} seconds and try again.`,
      },
      429
    );
  }

  const raw = await request.text();
  if (raw.length > 4096) {
    return authJson({ error: "Request too large." }, 413);
  }

  let parsed: z.infer<typeof LoginSchema>;
  try {
    const result = LoginSchema.safeParse(JSON.parse(raw));
    if (!result.success) {
      const issue = result.error.issues[0];
      if (issue?.path[0] === "email") {
        return authJson({ error: "Please enter a valid email address." }, 400);
      }
      return authJson({ error: "Please enter your email and password." }, 400);
    }
    parsed = result.data;
  } catch {
    return authJson({ error: "Invalid sign-in request." }, 400);
  }

  const normalizedEmail = parsed.email.toLowerCase();
  const grant = await supabasePasswordGrant({
    email: normalizedEmail,
    password: parsed.password,
  });

  if (!grant.ok) {
    return authJson({ error: grant.message, code: grant.code }, grant.status);
  }

  const finalized = await finalizeSupabaseUserSession({
    request,
    user: grant.user,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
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
