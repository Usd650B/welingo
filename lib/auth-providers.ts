/**
 * Server-side discovery of which Supabase Auth sign-in methods are actually
 * enabled, so the UI never shows a sign-in button that will fail.
 * Reads the public `/auth/v1/settings` endpoint (anon key only, no secrets).
 */

export type AuthProviderStatus = {
  /** Supabase Auth is configured for this deployment. */
  supabase: boolean;
  /** Google OAuth provider is enabled in Supabase Auth. */
  google: boolean;
  /** Email one-time code / magic link sign-in is enabled. */
  email: boolean;
};

const CACHE_TTL_MS = 60_000;

const scope = globalThis as typeof globalThis & {
  welAuthProviders?: { at: number; value: AuthProviderStatus };
};

export async function getAuthProviderStatus(): Promise<AuthProviderStatus> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return { supabase: false, google: false, email: false };
  }

  const cached = scope.welAuthProviders;
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.value;
  }

  try {
    const res = await fetch(`${url}/auth/v1/settings`, {
      headers: { apikey: anon },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as {
      external?: Record<string, boolean>;
      disable_signup?: boolean;
    };
    const value: AuthProviderStatus = {
      supabase: true,
      google: Boolean(data.external?.google),
      email: Boolean(data.external?.email),
    };
    scope.welAuthProviders = { at: Date.now(), value };
    return value;
  } catch {
    // Transient network failure: show both options rather than hiding sign-in.
    return { supabase: true, google: true, email: true };
  }
}
