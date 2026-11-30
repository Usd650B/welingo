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
 * Registers a real Supabase Auth user with email + password and binds an
 * HttpOnly WeLingo session cookie immediately — without depending on Supabase's
 * 2-email/hour built-in default SMTP limit.
 *
 * Security guarantees:
 * - Same-origin enforcement + per-IP rate limiting.
 * - Never overwrites or modifies existing accounts (returns 409 Conflict).
 * - New accounts ALWAYS initialize with 0 translation minutes.
 */

const SignupSchema = z
  .object({
    fullName: z.string().trim().max(80).optional(),
    email: z.string().trim().email().max(160),
    password: z.string().min(8).max(128),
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
    return authJson({ error: "Sign-up is not available right now." }, 503);
  }

  const ip = getClientIp(request);
  const ipLimit = await checkAuthRateLimitAsync(`signup:ip:${ip}`, 10);
  if (!ipLimit.allowed) {
    return authJson(
      {
        error: `Too many sign-up attempts. Please wait ${ipLimit.retryAfterSeconds} seconds and try again.`,
      },
      429
    );
  }

  const raw = await request.text();
  if (raw.length > 4096) {
    return authJson({ error: "Request too large." }, 413);
  }

  let parsed: z.infer<typeof SignupSchema>;
  try {
    const result = SignupSchema.safeParse(JSON.parse(raw));
    if (!result.success) {
      const issue = result.error.issues[0];
      if (issue?.path[0] === "email") {
        return authJson({ error: "Please enter a valid email address." }, 400);
      }
      if (issue?.path[0] === "password") {
        return authJson(
          { error: "Password must be at least 8 characters long." },
          400
        );
      }
      return authJson({ error: "Please check your registration details." }, 400);
    }
    parsed = result.data;
  } catch {
    return authJson({ error: "Invalid registration request." }, 400);
  }

  const normalizedEmail = parsed.email.toLowerCase();
  const cleanName = parsed.fullName?.trim() || "";

  let createRes: Response;
  try {
    createRes = await fetch(`${env.supabaseUrl}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: env.serviceRole,
        Authorization: `Bearer ${env.serviceRole}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password: parsed.password,
        email_confirm: true,
        user_metadata: {
          ...(cleanName ? { full_name: cleanName } : {}),
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return authJson(
      { error: "We couldn't reach the sign-in service. Please try again." },
      502
    );
  }

  if (!createRes.ok) {
    const errBody = (await createRes.json().catch(() => ({}))) as {
      error_code?: string;
      msg?: string;
      message?: string;
    };
    const code = String(errBody.error_code || "").toLowerCase();
    const msg = String(errBody.msg || errBody.message || "").toLowerCase();

    if (
      createRes.status === 422 ||
      code === "email_exists" ||
      code === "user_already_exists" ||
      msg.includes("already been registered") ||
      msg.includes("already exists")
    ) {
      return authJson(
        {
          error:
            "An account with this email already exists. Please sign in instead.",
          code: "email_exists",
        },
        409
      );
    }

    if (msg.includes("password")) {
      return authJson(
        { error: "Please choose a stronger password (at least 8 characters)." },
        400
      );
    }

    return authJson(
      { error: "We couldn't create your account right now. Please try again." },
      500
    );
  }

  const grant = await supabasePasswordGrant({
    email: normalizedEmail,
    password: parsed.password,
  });

  if (!grant.ok) {
    return authJson({ error: grant.message }, grant.status);
  }

  const finalized = await finalizeSupabaseUserSession({
    request,
    user: grant.user,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    displayNameOverride: cleanName || undefined,
    next: parsed.next,
    intent: parsed.intent,
  });

  if (!finalized.ok) {
    return authJson({ error: finalized.error }, finalized.status);
  }

  return authJson({ redirectTo: finalized.redirectTo }, 201, {
    "Set-Cookie": finalized.cookie,
  });
}
