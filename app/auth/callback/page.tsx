"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { BrandLogo } from "../../../components/BrandLogo";
import {
  bindSupabaseSession,
  consumeStoredAuthContext,
  friendlyAuthError,
} from "../../../lib/api-client";
import { getSupabaseBrowserClient } from "../../../lib/supabase-browser";

const activeExchanges = new Map<string, Promise<string>>();

type OtpVerifyType = "email" | "magiclink" | "signup" | "recovery" | "email_change";

function isOtpType(v: string | null): v is OtpVerifyType {
  return (
    v === "email" ||
    v === "magiclink" ||
    v === "signup" ||
    v === "recovery" ||
    v === "email_change"
  );
}

function CallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const storedCtx = consumeStoredAuthContext();
    const code = searchParams.get("code");
    const tokenHash = searchParams.get("token_hash");
    const type = searchParams.get("type");
    const next = searchParams.get("next") || storedCtx.next || undefined;
    const rawIntent = searchParams.get("intent");
    const intent =
      rawIntent === "early-access"
        ? "early-access"
        : storedCtx.intent === "early-access"
        ? "early-access"
        : undefined;

    const hashParams = new URLSearchParams(
      typeof window !== "undefined" && window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : ""
    );
    const oauthError =
      searchParams.get("error_description") ||
      searchParams.get("error") ||
      hashParams.get("error_description") ||
      hashParams.get("error");

    if (oauthError && oauthError.toLowerCase().includes("access_denied")) {
      router.replace("/login?error=cancelled");
      return;
    }

    const sb = getSupabaseBrowserClient();
    if (!sb && !oauthError) {
      router.replace("/login?error=missing_oauth_configuration");
      return;
    }

    const exchangeKey =
      oauthError || code || tokenHash || hashParams.get("access_token") || "session";

    async function completeAuth(): Promise<string> {
      if (oauthError) {
        throw new Error(friendlyAuthError(oauthError));
      }
      let session: { access_token: string; refresh_token: string } | null = null;

      if (code) {
        const { data, error: exErr } = await sb!.auth.exchangeCodeForSession(code);
        if (exErr || !data.session) {
          throw new Error(friendlyAuthError(exErr ?? "Sign-in code expired."));
        }
        session = data.session;
      } else if (tokenHash && isOtpType(type)) {
        const { data, error: otpErr } = await sb!.auth.verifyOtp({
          token_hash: tokenHash,
          type,
        });
        if (otpErr || !data.session) {
          throw new Error(friendlyAuthError(otpErr ?? "Sign-in link expired."));
        }
        session = data.session;
      } else if (hashParams.get("access_token") && hashParams.get("refresh_token")) {
        const { data, error: setErr } = await sb!.auth.setSession({
          access_token: hashParams.get("access_token")!,
          refresh_token: hashParams.get("refresh_token")!,
        });
        if (setErr || !data.session) {
          throw new Error(friendlyAuthError(setErr ?? "Sign-in link expired."));
        }
        session = data.session;
      } else {
        const { data } = await sb!.auth.getSession();
        if (data.session) {
          session = data.session;
        }
      }

      if (!session) {
        throw new Error(
          "Your sign-in link has expired or was already used. Please sign in again."
        );
      }

      return bindSupabaseSession(session, { next, intent });
    }

    let promise = activeExchanges.get(exchangeKey);
    if (!promise) {
      promise = completeAuth();
      activeExchanges.set(exchangeKey, promise);
    }

    promise
      .then((redirectTo) => {
        if (cancelled) return;
        router.replace(redirectTo);
        router.refresh();
      })
      .catch((err) => {
        activeExchanges.delete(exchangeKey);
        if (cancelled) return;
        setError(friendlyAuthError(err));
      });

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-sm text-center">
        <div className="flex justify-center">
          <BrandLogo href="/" size="sm" />
        </div>

        {error ? (
          <div className="mt-8 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
              <AlertCircle className="h-5 w-5" strokeWidth={1.85} />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-[var(--text-primary)]">
              Sign-in couldn&apos;t be completed
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              {error}
            </p>
            <Link
              href="/login"
              className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              Back to sign in
            </Link>
          </div>
        ) : (
          <div className="mt-8">
            <div
              aria-hidden="true"
              className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--brand-soft)]"
            >
              <div className="flex items-center gap-1">
                <span className="h-2.5 w-1 animate-pulse rounded-full bg-[var(--brand)]" />
                <span className="h-4 w-1 animate-pulse rounded-full bg-[var(--brand)] [animation-delay:150ms]" />
                <span className="h-5 w-1 animate-pulse rounded-full bg-[var(--brand)] [animation-delay:300ms]" />
                <span className="h-3.5 w-1 animate-pulse rounded-full bg-[var(--brand)] [animation-delay:450ms]" />
              </div>
            </div>
            <h1 className="mt-5 text-lg font-semibold text-[var(--text-primary)]">
              Finishing sign-in...
            </h1>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
              Securing your WeLingo account.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)] text-sm text-[var(--text-secondary)]">
          Finishing sign-in...
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  );
}
