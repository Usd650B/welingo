import { createHash } from "node:crypto";
import { loadAppSettings } from "./config";
import { createEarlyAccessRegistration } from "./inquiries-server";
import {
  createBoundSessionCookie,
  getAccountStatus,
} from "./profile-server";

export type SupabaseAuthUser = {
  id: string;
  email?: string | null;
  is_anonymous?: boolean;
  user_metadata?: Record<string, unknown>;
};

export type PasswordGrantResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      user: SupabaseAuthUser;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    };

type RateBucket = { count: number; resetAt: number };

const rateScope = globalThis as typeof globalThis & {
  welAuthRate?: Map<string, RateBucket>;
};
const authRateMap = (rateScope.welAuthRate ??= new Map());

export function authJson(body: unknown, status = 200, headers?: HeadersInit) {
  const h = new Headers(headers);
  h.set("Cache-Control", "private, no-store");
  return Response.json(body, { status, headers: h });
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export function checkAuthRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  if (authRateMap.size > 5000) {
    for (const [k, b] of authRateMap) {
      if (b.resetAt <= now) authRateMap.delete(k);
    }
  }
  const existing = authRateMap.get(key);
  if (!existing || existing.resetAt <= now) {
    authRateMap.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (existing.count >= maxAttempts) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Distributed auth rate limiter backed by Postgres `room_quota` when Supabase
 * is configured, falling back to per-instance memory in offline dev/tests.
 */
export async function checkAuthRateLimitAsync(
  key: string,
  maxPerMinute: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const env = getSupabaseAuthEnv();
  if (env) {
    try {
      const hashed = createHash("sha256").update(`auth:${key}`).digest("hex");
      const res = await fetch(`${env.supabaseUrl}/rest/v1/rpc/room_quota`, {
        method: "POST",
        headers: {
          apikey: env.serviceRole,
          Authorization: `Bearer ${env.serviceRole}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ counter_key: hashed, ceiling: maxPerMinute }),
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const ok = await res.json();
        return { allowed: Boolean(ok), retryAfterSeconds: ok ? 0 : 60 };
      }
    } catch {
      /* fall back to local bucket */
    }
  }
  return checkAuthRateLimit(key, maxPerMinute, 60_000);
}

export function allowedOrigins(request: Request): Set<string> {
  const reqUrl = new URL(request.url);
  const set = new Set<string>([reqUrl.origin]);
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    reqUrl.protocol.replace(":", "");
  if (host) set.add(`${proto}://${host}`);
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (configured) set.add(configured);
  return set;
}

export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || allowedOrigins(request).has(origin);
}

export function getSupabaseAuthEnv() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !anon || !serviceRole) return null;
  return { supabaseUrl, anon, serviceRole };
}

export function safeNextPath(next: string | undefined, fallback: string): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\")
  ) {
    return fallback;
  }
  if (next.startsWith("/login") || next.startsWith("/auth/")) return fallback;
  return next;
}

export function tokenExpiryMs(accessToken: string): number {
  try {
    const payload = JSON.parse(
      Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")
    ) as { exp?: number };
    if (typeof payload.exp === "number") return payload.exp * 1000;
  } catch {
    /* fall through */
  }
  return Date.now() + 3600_000;
}

export async function supabasePasswordGrant(params: {
  email: string;
  password: string;
}): Promise<PasswordGrantResult> {
  const env = getSupabaseAuthEnv();
  if (!env) {
    return {
      ok: false,
      status: 503,
      code: "not_configured",
      message: "Sign-in is not available right now.",
    };
  }

  let res: Response;
  try {
    res = await fetch(`${env.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: env.anon,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: params.email,
        password: params.password,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: "network_error",
      message: "We couldn't reach the sign-in service. Please try again.",
    };
  }

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    user?: SupabaseAuthUser;
    error_code?: string;
    error?: string;
    error_description?: string;
    msg?: string;
  };

  if (!res.ok || !data.access_token || !data.refresh_token || !data.user?.id) {
    const rawCode = String(
      data.error_code || data.error || ""
    ).toLowerCase();
    const rawMsg = String(
      data.msg || data.error_description || data.error || ""
    ).toLowerCase();

    if (
      rawCode === "email_not_confirmed" ||
      rawMsg.includes("email not confirmed")
    ) {
      return {
        ok: false,
        status: 403,
        code: "email_not_confirmed",
        message:
          "Please confirm your email address first, or create an account with another email.",
      };
    }

    if (res.status === 429 || rawMsg.includes("rate limit")) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        message: "Too many sign-in attempts. Please wait a moment and try again.",
      };
    }

    return {
      ok: false,
      status: 401,
      code: "invalid_credentials",
      message:
        "Incorrect email or password. Please check your details and try again.",
    };
  }

  return {
    ok: true,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    user: data.user,
  };
}

export async function finalizeSupabaseUserSession(params: {
  request: Request;
  user: SupabaseAuthUser;
  accessToken: string;
  refreshToken: string;
  displayNameOverride?: string;
  next?: string;
  intent?: "early-access";
}): Promise<
  | { ok: true; redirectTo: string; cookie: string }
  | { ok: false; status: number; error: string }
> {
  const { user } = params;
  if (!user?.id || user.is_anonymous) {
    return {
      ok: false,
      status: 400,
      error: "Please sign in with Google or your email address.",
    };
  }

  const status = await getAccountStatus(user.id);
  if (status === "suspended") {
    return {
      ok: false,
      status: 403,
      error: "This account has been suspended. Please contact support.",
    };
  }
  if (status === "deleted") {
    return {
      ok: false,
      status: 403,
      error: "This account has been deleted and can no longer be accessed.",
    };
  }

  const meta = user.user_metadata ?? {};
  const email = user.email ?? null;
  const displayName =
    params.displayNameOverride?.trim() ||
    (typeof meta.full_name === "string" && meta.full_name) ||
    (typeof meta.name === "string" && meta.name) ||
    (email ? email.split("@")[0] : "");
  const avatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url) ||
    (typeof meta.picture === "string" && meta.picture) ||
    null;

  let cookie: string;
  try {
    cookie = await createBoundSessionCookie(params.request.url, {
      id: user.id,
      accessToken: params.accessToken,
      refreshToken: params.refreshToken,
      expiresAtMs: tokenExpiryMs(params.accessToken),
      displayName,
      email,
      avatarUrl,
      isGuest: false,
    });
  } catch {
    return {
      ok: false,
      status: 500,
      error: "We couldn't finish signing you in. Please try again.",
    };
  }

  const settings = await loadAppSettings();
  const appMode = settings.appMode;
  const wantsEarlyAccess =
    appMode === "PRELAUNCH" || params.intent === "early-access";

  if (wantsEarlyAccess && email) {
    await createEarlyAccessRegistration({
      userId: user.id,
      fullName: displayName,
      email,
      preferredLanguage: null,
      country: "",
    }).catch(() => {});
  }

  const redirectTo =
    appMode === "PRELAUNCH"
      ? "/early-access"
      : safeNextPath(
          params.next,
          wantsEarlyAccess ? "/early-access" : "/talk"
        );

  return { ok: true, redirectTo, cookie };
}
