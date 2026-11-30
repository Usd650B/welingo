"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Sparkles, X } from "lucide-react";
import { LANGUAGE_LIST, type LanguageCode } from "../lib/languages";
import { fetchProfile, submitEarlyAccess } from "../lib/api-client";

export function EarlyAccessModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [preferredLanguage, setPreferredLanguage] =
    useState<LanguageCode>("en");
  const [country, setCountry] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [doneMessage, setDoneMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void fetchProfile()
      .then((profile) => {
        if (!alive) return;
        if (profile.displayName) {
          setFullName((prev) => (prev ? prev : profile.displayName));
        }
        if (profile.email) {
          setEmail((prev) => (prev ? prev : profile.email ?? ""));
        }
        if (profile.preferredLanguage) {
          setPreferredLanguage(profile.preferredLanguage);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await submitEarlyAccess({
        fullName,
        email,
        preferredLanguage,
        country,
      });
      setDoneMessage(res.message);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not register for early access."
      );
    } finally {
      setBusy(false);
    }
  }

  function resetAndClose() {
    setDoneMessage("");
    setError("");
    onClose();
  }

  const inputClass =
    "mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="early-access-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
          onClick={resetAndClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { y: 20, opacity: 0.96 }}
            animate={{ y: 0, opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { y: 20, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92svh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl sm:p-7"
            style={{
              paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 text-xs font-medium text-[var(--brand-text)]">
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={1.85} />
                  Free registration
                </span>
                <h2
                  id="early-access-title"
                  className="mt-3 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]"
                >
                  Get early access
                </h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Reserve your WeLingo account for free. Translation minutes and
                  subscriptions become available when launch opens.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close early access form"
                onClick={resetAndClose}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" strokeWidth={1.8} />
              </button>
            </div>

            {doneMessage ? (
              <div
                data-testid="early-access-success"
                className="mt-6 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-6 text-center"
              >
                <CheckCircle2
                  className="mx-auto h-10 w-10 text-[var(--brand)]"
                  strokeWidth={1.8}
                />
                <h3 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
                  You&apos;re registered
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {doneMessage}
                </p>
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--brand)] px-6 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                >
                  Done
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="mt-5 space-y-4"
              >
                {error && (
                  <p
                    role="alert"
                    className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs font-medium text-[var(--danger-text)]"
                  >
                    {error}
                  </p>
                )}

                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Full name
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your name"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Email address
                  </span>
                  <input
                    type="email"
                    required
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className={inputClass}
                  />
                </label>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Preferred language
                    </span>
                    <select
                      value={preferredLanguage}
                      onChange={(e) =>
                        setPreferredLanguage(e.target.value as LanguageCode)
                      }
                      className={inputClass}
                    >
                      {LANGUAGE_LIST.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.nativeName} ({l.englishName})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Country (optional)
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="Kenya"
                      className={inputClass}
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  data-testid="submit-early-access"
                  className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                >
                  {busy ? "Registering..." : "Request early access"}
                </button>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
