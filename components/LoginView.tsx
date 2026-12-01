"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  User,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { LANGUAGE_LIST, type LanguageCode } from "../lib/languages";
import type { AuthProviderStatus } from "../lib/auth-providers";
import type { PublicAppConfig } from "../lib/config";
import { getSupabaseBrowserClient } from "../lib/supabase-browser";
import {
  AuthApiError,
  bindSupabaseSession,
  friendlyAuthError,
  registerFreeProfile,
  requestPasswordReset,
  sendEmailSignInCode,
  signInWithEmailPassword,
  signUpWithEmailPassword,
  startGoogleSignIn,
  verifyEmailSignInCode,
} from "../lib/api-client";

const ERROR_MESSAGES: Record<string, string> = {
  missing_oauth_configuration:
    "Sign-in isn't configured in this environment yet.",
  auth_exchange_failed: "Sign-in couldn't be completed. Please try again.",
  auth_callback_error:
    "We hit a temporary issue finishing sign-in. Please try again.",
  cancelled: "Sign-in was cancelled. You can try again anytime.",
};

type AuthMode = "signin" | "signup" | "otp" | "reset";

function GoogleMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[18px] w-[18px] shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.3A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.58.38-2.3V6.6H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.4l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.1c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

function LoginFormContent({
  providers,
}: {
  providers: AuthProviderStatus;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const modeParam = searchParams.get("mode") || "";
  const nextParam = searchParams.get("next") || "";
  const urlError = searchParams.get("error") || "";

  const nextPath =
    nextParam.startsWith("/") &&
    !nextParam.startsWith("//") &&
    !nextParam.startsWith("/login")
      ? nextParam
      : "/talk";

  const signInContext = { next: nextPath };

  const [authMode, setAuthMode] = useState<AuthMode>(
    modeParam === "signup" ? "signup" : "signin"
  );
  const [otpStep, setOtpStep] = useState<"email" | "code">("email");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [statusNote, setStatusNote] = useState("");

  // Local dev fallback state (used only when Supabase env is unset)
  const [displayName, setDisplayName] = useState("");
  const [country, setCountry] = useState("");
  const [preferredLanguage, setPreferredLanguage] =
    useState<LanguageCode>("en");

  const [busyMethod, setBusyMethod] = useState<
    | null
    | "google"
    | "signin"
    | "signup"
    | "reset"
    | "email"
    | "verify"
    | "resend"
    | "local"
  >(null);
  const [error, setError] = useState(
    urlError ? ERROR_MESSAGES[urlError] || friendlyAuthError(urlError) : ""
  );
  const [errorCode, setErrorCode] = useState<string>("");

  useEffect(() => {
    if (urlError) return;
    let active = true;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    void supabase.auth
      .getSession()
      .then(async ({ data, error: sessionError }) => {
        if (sessionError) throw sessionError;
        const session = data.session;
        if (!session || session.user.is_anonymous) return;
        const redirectTo = await bindSupabaseSession(session, { next: nextPath });
        if (!active) return;
        router.replace(redirectTo);
        router.refresh();
      })
      .catch((err) => {
        if (active) setError(friendlyAuthError(err));
      });

    return () => {
      active = false;
    };
  }, [nextPath, router, urlError]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((c) => (c <= 1 ? 0 : c - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const showGoogle = providers.supabase && providers.google;
  const showEmail = providers.supabase && providers.email;
  const showLocalFallback = !providers.supabase;
  const isBusy = busyMethod !== null;

  function switchMode(next: AuthMode) {
    setAuthMode(next);
    setOtpStep("email");
    setOtpCode("");
    setError("");
    setErrorCode("");
    setStatusNote("");
  }

  async function handleGoogle() {
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("google");
    try {
      await startGoogleSignIn(signInContext);
    } catch (err) {
      setError(friendlyAuthError(err));
      setBusyMethod(null);
    }
  }

  async function handlePasswordSignIn(e: React.FormEvent) {
    e.preventDefault();
    const cleanedEmail = email.trim();
    if (!cleanedEmail || !cleanedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("signin");
    try {
      const redirectTo = await signInWithEmailPassword(
        { email: cleanedEmail, password },
        signInContext
      );
      router.replace(redirectTo);
      router.refresh();
    } catch (err) {
      if (err instanceof AuthApiError) {
        setError(err.message);
        setErrorCode(err.code || "");
      } else {
        setError(friendlyAuthError(err));
      }
      setBusyMethod(null);
    }
  }

  async function handlePasswordSignUp(e: React.FormEvent) {
    e.preventDefault();
    const cleanedEmail = email.trim();
    if (!cleanedEmail || !cleanedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("signup");
    try {
      const redirectTo = await signUpWithEmailPassword(
        { fullName: fullName.trim() || undefined, email: cleanedEmail, password },
        signInContext
      );
      router.replace(redirectTo);
      router.refresh();
    } catch (err) {
      if (err instanceof AuthApiError) {
        setError(err.message);
        setErrorCode(err.code || "");
      } else {
        setError(friendlyAuthError(err));
      }
      setBusyMethod(null);
    }
  }

  async function handlePasswordResetRequest(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || !cleaned.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("reset");
    try {
      await requestPasswordReset(cleaned);
      setStatusNote(
        `If an account exists for ${cleaned}, a password reset link has been sent.`
      );
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusyMethod(null);
    }
  }

  async function handleSendEmailCode(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || !cleaned.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("email");
    try {
      await sendEmailSignInCode(cleaned, signInContext);
      setOtpStep("code");
      setOtpCode("");
      setCooldown(60);
      setStatusNote(`We sent a sign-in link and code to ${cleaned}.`);
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusyMethod(null);
    }
  }

  async function handleResendCode() {
    if (cooldown > 0 || isBusy) return;
    setError("");
    setErrorCode("");
    setStatusNote("");
    setBusyMethod("resend");
    try {
      await sendEmailSignInCode(email.trim(), signInContext);
      setCooldown(60);
      setStatusNote(`A fresh sign-in email was sent to ${email.trim()}.`);
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusyMethod(null);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = otpCode.replace(/\s+/g, "");
    if (cleaned.length < 6) {
      setError("Enter the verification code from your email.");
      return;
    }
    setError("");
    setErrorCode("");
    setBusyMethod("verify");
    try {
      const redirectTo = await verifyEmailSignInCode(
        email.trim(),
        cleaned,
        signInContext
      );
      router.replace(redirectTo);
      router.refresh();
    } catch (err) {
      setError(friendlyAuthError(err));
      setBusyMethod(null);
    }
  }

  async function handleLocalDevSession(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusyMethod("local");
    try {
      await registerFreeProfile({
        displayName,
        email,
        preferredLanguage,
      });
      if (typeof window !== "undefined") {
        localStorage.setItem("wl-lang", preferredLanguage);
      }
      router.push(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
      setBusyMethod(null);
    }
  }

  const heading =
    authMode === "reset"
      ? "Reset your password"
      : authMode === "otp" && otpStep === "code"
      ? "Check your inbox"
      : authMode === "signup"
      ? "Create your account"
      : "Welcome to WeLingo";

  const subtitle =
    authMode === "reset"
      ? "Enter your email address and we'll send you a link to set a new password."
      : authMode === "otp" && otpStep === "code"
      ? "Tap the sign-in link in your email or enter your verification code."
      : authMode === "signup"
      ? "Free registration. No phone number required."
      : "Sign in to start or join a live conversation.";

  return (
    <div
      className="flex min-h-svh flex-col justify-between bg-[var(--bg-main)] px-5 py-8 text-[var(--text-primary)] sm:px-6"
      style={{
        paddingTop: "max(1.75rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.75rem, env(safe-area-inset-bottom))",
      }}
    >
      {/* Minimal centered logo header */}
      <header className="mx-auto flex w-full max-w-[380px] items-center justify-center">
        <BrandLogo href="/" size="md" />
      </header>

      {/* Minimal centered authentication column */}
      <main className="mx-auto my-8 w-full max-w-[380px]">
        <div className="text-center">
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            {heading}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {subtitle}
          </p>
        </div>

        <div aria-live="polite">
          {error && (
            <div
              role="alert"
              className="mt-5 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs leading-relaxed font-medium text-[var(--danger-text)]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              {errorCode === "email_exists" && (
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="mt-2 ml-6 text-xs font-semibold underline underline-offset-2"
                >
                  Switch to Sign in
                </button>
              )}
              {authMode === "otp" && (
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="mt-2 ml-6 text-xs font-semibold underline underline-offset-2"
                >
                  Use email and password instead
                </button>
              )}
            </div>
          )}

          {statusNote && !error && (
            <p className="mt-5 flex items-start gap-2.5 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-xs leading-relaxed font-medium text-[var(--brand-text)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{statusNote}</span>
            </p>
          )}
        </div>

        {providers.supabase && (
          <div className="mt-7 space-y-4">
            {showGoogle && authMode !== "otp" && authMode !== "reset" && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  data-testid="google-oauth-btn"
                  onClick={() => void handleGoogle()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60"
                >
                  <GoogleMark />
                  <span>
                    {busyMethod === "google"
                      ? "Redirecting to Google..."
                      : "Continue with Google"}
                  </span>
                </button>

                {showEmail && (
                  <div className="relative flex items-center py-0.5">
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                    <span className="px-3 text-xs text-[var(--text-muted)]">
                      or
                    </span>
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                  </div>
                )}
              </>
            )}

            {showEmail && authMode !== "otp" && authMode !== "reset" && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === "signin"}
                  data-testid="auth-tab-signin"
                  onClick={() => switchMode("signin")}
                  className={`min-h-[38px] rounded-full text-xs font-medium transition ${
                    authMode === "signin"
                      ? "bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === "signup"}
                  data-testid="auth-tab-signup"
                  onClick={() => switchMode("signup")}
                  className={`min-h-[38px] rounded-full text-xs font-medium transition ${
                    authMode === "signup"
                      ? "bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Create account
                </button>
              </div>
            )}

            {showEmail && (
              <AnimatePresence mode="wait" initial={false}>
                {authMode === "signin" ? (
                  <motion.form
                    key="mode-signin"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    onSubmit={(e) => void handlePasswordSignIn(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <label className="block">
                      <span className="sr-only">Email address</span>
                      <div className="relative">
                        <Mail
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          inputMode="email"
                          maxLength={160}
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError("");
                          }}
                          placeholder="Email address"
                          data-testid="login-email-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <label className="block">
                      <span className="sr-only">Password</span>
                      <div className="relative">
                        <Lock
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type={showPassword ? "text" : "password"}
                          required
                          autoComplete="current-password"
                          maxLength={128}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (error) setError("");
                          }}
                          placeholder="Password"
                          data-testid="login-password-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-11 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={
                            showPassword ? "Hide password" : "Show password"
                          }
                          className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1.5 text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                          ) : (
                            <Eye className="h-4 w-4" strokeWidth={1.8} />
                          )}
                        </button>
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isBusy}
                      data-testid="login-email-submit"
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                    >
                      {busyMethod === "signin" ? "Signing in..." : "Sign in"}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} />
                    </button>

                    <div className="flex items-center justify-between pt-1 text-xs">
                      <button
                        type="button"
                        onClick={() => switchMode("reset")}
                        className="font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        Forgot password?
                      </button>
                      <button
                        type="button"
                        onClick={() => switchMode("otp")}
                        className="font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        Use one-time code
                      </button>
                    </div>
                  </motion.form>
                ) : authMode === "reset" ? (
                  <motion.form
                    key="mode-reset"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    onSubmit={(e) => void handlePasswordResetRequest(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <label className="block">
                      <span className="sr-only">Email address</span>
                      <div className="relative">
                        <Mail
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          inputMode="email"
                          maxLength={160}
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError("");
                          }}
                          placeholder="Email address"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isBusy}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                    >
                      {busyMethod === "reset"
                        ? "Sending reset link..."
                        : "Send reset link"}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} />
                    </button>

                    <div className="pt-1 text-center">
                      <button
                        type="button"
                        onClick={() => switchMode("signin")}
                        className="text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        Back to sign in
                      </button>
                    </div>
                  </motion.form>
                ) : authMode === "signup" ? (
                  <motion.form
                    key="mode-signup"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    onSubmit={(e) => void handlePasswordSignUp(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <label className="block">
                      <span className="sr-only">Full name</span>
                      <div className="relative">
                        <User
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="text"
                          autoComplete="name"
                          maxLength={80}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Your name"
                          data-testid="signup-name-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <label className="block">
                      <span className="sr-only">Email address</span>
                      <div className="relative">
                        <Mail
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          inputMode="email"
                          maxLength={160}
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError("");
                          }}
                          placeholder="Email address"
                          data-testid="login-email-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <label className="block">
                      <span className="sr-only">Password</span>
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
                          placeholder="Create password (8+ characters)"
                          data-testid="login-password-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-11 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={
                            showPassword ? "Hide password" : "Show password"
                          }
                          className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1.5 text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                          ) : (
                            <Eye className="h-4 w-4" strokeWidth={1.8} />
                          )}
                        </button>
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isBusy}
                      data-testid="signup-submit"
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                    >
                      {busyMethod === "signup"
                        ? "Creating account..."
                        : "Create free account"}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} />
                    </button>
                  </motion.form>
                ) : otpStep === "email" ? (
                  <motion.form
                    key="mode-otp-email"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    onSubmit={(e) => void handleSendEmailCode(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <label className="block">
                      <span className="sr-only">Email address</span>
                      <div className="relative">
                        <Mail
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          inputMode="email"
                          maxLength={160}
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError("");
                          }}
                          placeholder="Email address"
                          data-testid="login-email-input"
                          className="min-h-[48px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-11 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isBusy}
                      data-testid="login-otp-send"
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                    >
                      {busyMethod === "email"
                        ? "Sending email..."
                        : "Send sign-in code"}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} />
                    </button>

                    <div className="pt-1 text-center">
                      <button
                        type="button"
                        onClick={() => switchMode("signin")}
                        className="text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        Back to email &amp; password
                      </button>
                    </div>
                  </motion.form>
                ) : (
                  <motion.form
                    key="mode-otp-code"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    onSubmit={(e) => void handleVerifyCode(e)}
                    className="space-y-3.5"
                    noValidate
                  >
                    <div className="flex items-center justify-between rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {email.trim()}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpStep("email");
                          setOtpCode("");
                          setError("");
                          setStatusNote("");
                        }}
                        className="ml-3 shrink-0 font-medium text-[var(--brand-text)] hover:underline"
                      >
                        Change
                      </button>
                    </div>

                    <label className="block">
                      <span className="sr-only">Verification code</span>
                      <div className="relative">
                        <KeyRound
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          autoFocus
                          maxLength={8}
                          value={otpCode}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/[^\d]/g, "");
                            setOtpCode(digits);
                            if (error) setError("");
                          }}
                          placeholder="000000"
                          data-testid="login-otp-input"
                          className="min-h-[50px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] py-2.5 pr-4 pl-10 text-center font-mono text-lg font-semibold tracking-[0.3em] text-[var(--text-primary)] placeholder:tracking-[0.2em] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <button
                      type="submit"
                      disabled={isBusy || otpCode.length < 6}
                      data-testid="login-otp-verify"
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                    >
                      {busyMethod === "verify"
                        ? "Signing in..."
                        : "Verify & continue"}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} />
                    </button>

                    <div className="flex items-center justify-between pt-1 text-xs text-[var(--text-secondary)]">
                      <span>Didn&apos;t receive a code?</span>
                      <button
                        type="button"
                        disabled={cooldown > 0 || isBusy}
                        onClick={() => void handleResendCode()}
                        className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] transition hover:text-[var(--brand-text)] disabled:text-[var(--text-muted)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.85} />
                        {cooldown > 0
                          ? `Resend in ${cooldown}s`
                          : busyMethod === "resend"
                          ? "Sending..."
                          : "Resend code"}
                      </button>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>
            )}

            {!showGoogle && !showEmail && (
              <p className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-center text-xs text-[var(--text-secondary)]">
                Sign-in methods are temporarily unavailable. Please try again
                shortly.
              </p>
            )}
          </div>
        )}

        {/* Offline / local dev fallback only when Supabase env is unset */}
        {showLocalFallback && (
          <div className="mt-6 space-y-4">
            <p className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-center text-xs text-[var(--text-secondary)]">
              Local development session (offline mode)
            </p>

            <form
              onSubmit={(e) => void handleLocalDevSession(e)}
              className="space-y-3"
            >
              <input
                type="text"
                required
                maxLength={48}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="min-h-[46px] w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <input
                type="email"
                required
                maxLength={160}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="min-h-[46px] w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={preferredLanguage}
                  onChange={(e) =>
                    setPreferredLanguage(e.target.value as LanguageCode)
                  }
                  aria-label="Preferred language"
                  className="min-h-[46px] w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)]"
                >
                  {LANGUAGE_LIST.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.nativeName}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  maxLength={80}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Country (optional)"
                  className="min-h-[46px] w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
              >
                {busyMethod === "local" ? "Continuing..." : "Continue"}
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </form>
          </div>
        )}

        <p className="mt-6 text-center text-xs text-[var(--text-muted)]">
          New accounts start with 0 translation minutes. Never charged
          automatically.
        </p>
      </main>

      {/* Clean legal footer */}
      <footer className="mx-auto flex w-full max-w-[380px] items-center justify-center gap-3 text-xs text-[var(--text-secondary)]">
        <Link
          href="/terms"
          className="transition hover:text-[var(--text-primary)]"
        >
          Terms of use
        </Link>
        <span className="text-[var(--border-subtle)]">|</span>
        <Link
          href="/privacy"
          className="transition hover:text-[var(--text-primary)]"
        >
          Privacy policy
        </Link>
      </footer>
    </div>
  );
}

export function LoginView({
  providers,
}: {
  config: PublicAppConfig;
  providers: AuthProviderStatus;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)]">
          <div className="h-8 w-8 animate-pulse rounded-full bg-[var(--brand-soft)]" />
        </div>
      }
    >
      <LoginFormContent providers={providers} />
    </Suspense>
  );
}
