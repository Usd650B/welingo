"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { BrandLogo } from "../../../components/BrandLogo";
import { bindSupabaseSession, friendlyAuthError } from "../../../lib/api-client";
import { getSupabaseBrowserClient } from "../../../lib/supabase-browser";

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [ready, setReady] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      queueMicrotask(() => {
        if (!cancelled) {
          setLinkError("Password reset isn't configured in this environment.");
          setReady(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    async function prepareSession() {
      const code = searchParams.get("code");
      const tokenHash = searchParams.get("token_hash");
      const hashParams = new URLSearchParams(
        typeof window !== "undefined" && window.location.hash.startsWith("#")
          ? window.location.hash.slice(1)
          : ""
      );

      if (code) {
        const { error: exErr } = await sb!.auth.exchangeCodeForSession(code);
        if (exErr) throw new Error(friendlyAuthError(exErr));
      } else if (tokenHash) {
        const { error: otpErr } = await sb!.auth.verifyOtp({
          token_hash: tokenHash,
          type: "recovery",
        });
        if (otpErr) throw new Error(friendlyAuthError(otpErr));
      } else if (
        hashParams.get("access_token") &&
        hashParams.get("refresh_token")
      ) {
        const { error: setErr } = await sb!.auth.setSession({
          access_token: hashParams.get("access_token")!,
          refresh_token: hashParams.get("refresh_token")!,
        });
        if (setErr) throw new Error(friendlyAuthError(setErr));
      }

      const { data } = await sb!.auth.getSession();
      if (!data.session) {
        throw new Error(
          "This password reset link has expired or was already used. Request a new link from the sign-in screen."
        );
      }
    }

    prepareSession()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setLinkError(friendlyAuthError(err));
          setReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;

    setError("");
    setBusy(true);
    try {
      const { error: updErr } = await sb.auth.updateUser({ password });
      if (updErr) throw new Error(friendlyAuthError(updErr));

      const { data } = await sb.auth.getSession();
      if (!data.session) {
        router.replace("/login");
        return;
      }
      const redirectTo = await bindSupabaseSession(data.session, {
        next: "/talk",
      });
      router.replace(redirectTo);
      router.refresh();
    } catch (err) {
      setError(friendlyAuthError(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-svh flex-col justify-between bg-[var(--bg-main)] px-5 py-8 text-[var(--text-primary)] sm:px-6">
      <header className="mx-auto flex w-full max-w-[380px] items-center justify-center">
        <BrandLogo href="/" size="md" />
      </header>

      <main className="mx-auto my-8 w-full max-w-[380px]">
        {!ready ? (
          <div className="text-center">
            <h1 className="text-xl font-semibold text-[var(--text-primary)]">
              Verifying reset link...
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Just a moment while we prepare your account.
            </p>
          </div>
        ) : linkError ? (
          <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
              <AlertCircle className="h-5 w-5" strokeWidth={1.85} />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-[var(--text-primary)]">
              Reset link unavailable
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              {linkError}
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
          <div>
            <div className="text-center">
              <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
                Set a new password
              </h1>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">
                Choose a strong password of at least 8 characters.
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="mt-5 flex items-start gap-2.5 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs leading-relaxed font-medium text-[var(--danger-text)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </p>
            )}

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="mt-7 space-y-3"
              noValidate
            >
              <label className="block">
                <span className="sr-only">New password</span>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                    strokeWidth={1.8}
                  />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="New password (8+ characters)"
                    className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-11 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.8} />
                    )}
                  </button>
                </div>
              </label>

              <label className="block">
                <span className="sr-only">Confirm new password</span>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                    strokeWidth={1.8}
                  />
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="Confirm new password"
                    className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
              >
                {busy ? "Updating password..." : "Update password & sign in"}
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </form>
          </div>
        )}
      </main>

      <footer className="mx-auto flex w-full max-w-[380px] items-center justify-center gap-3 text-xs text-[var(--text-secondary)]">
        <Link href="/login" className="transition hover:text-[var(--text-primary)]">
          Sign in
        </Link>
        <span className="text-[var(--border-subtle)]">|</span>
        <Link href="/support" className="transition hover:text-[var(--text-primary)]">
          Support
        </Link>
      </footer>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)] text-sm text-[var(--text-secondary)]">
          Loading...
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
