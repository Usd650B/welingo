"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Building2, CheckCircle2, X } from "lucide-react";
import { EMPLOYEE_COUNT_OPTIONS } from "../lib/billing";
import { fetchProfile, submitBusinessInquiry } from "../lib/api-client";

export function BusinessInquiryModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [country, setCountry] = useState("");
  const [phoneOrWhatsapp, setPhoneOrWhatsapp] = useState("");
  const [employeeEstimate, setEmployeeEstimate] = useState<string>(
    EMPLOYEE_COUNT_OPTIONS[0]
  );
  const [businessNeeds, setBusinessNeeds] = useState("");
  const [website, setWebsite] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submittedMsg, setSubmittedMsg] = useState("");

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
          setWorkEmail((prev) => (prev ? prev : profile.email ?? ""));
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
      const res = await submitBusinessInquiry({
        fullName,
        companyName,
        workEmail,
        country,
        phoneOrWhatsapp,
        employeeEstimate,
        businessNeeds,
        website,
      });
      setSubmittedMsg(res.message);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not submit your inquiry right now."
      );
    } finally {
      setBusy(false);
    }
  }

  function resetAndClose() {
    setSubmittedMsg("");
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
          aria-labelledby="business-inquiry-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
          onClick={resetAndClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { y: 20, opacity: 0.96 }}
            animate={{ y: 0, opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { y: 20, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92svh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl sm:p-7"
            style={{
              paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 text-xs font-medium text-[var(--brand-text)]">
                  <Building2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                  WeLingo Business · Custom pricing
                </span>
                <h2
                  id="business-inquiry-title"
                  className="mt-3 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]"
                >
                  Talk to sales
                </h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Tell us about your team and customers. We&apos;ll tailor a
                  shared minutes and QR setup for your business.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close sales inquiry form"
                onClick={resetAndClose}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" strokeWidth={1.8} />
              </button>
            </div>

            {submittedMsg ? (
              <div
                data-testid="business-inquiry-success"
                className="mt-6 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-6 text-center"
              >
                <CheckCircle2
                  className="mx-auto h-10 w-10 text-[var(--brand)]"
                  strokeWidth={1.8}
                />
                <h3 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
                  Inquiry received
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {submittedMsg}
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

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Full name
                    </span>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Amina Hassan"
                      className={inputClass}
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Company name
                    </span>
                    <input
                      type="text"
                      required
                      maxLength={140}
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Zanzibar Harbour Hotel"
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Work email
                    </span>
                    <input
                      type="email"
                      required
                      maxLength={160}
                      value={workEmail}
                      onChange={(e) => setWorkEmail(e.target.value)}
                      placeholder="amina@company.com"
                      className={inputClass}
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Country
                    </span>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="Tanzania"
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Phone or WhatsApp number
                    </span>
                    <input
                      type="tel"
                      required
                      maxLength={40}
                      value={phoneOrWhatsapp}
                      onChange={(e) => setPhoneOrWhatsapp(e.target.value)}
                      placeholder="+255 700 000 000"
                      className={inputClass}
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Estimated employees
                    </span>
                    <select
                      required
                      value={employeeEstimate}
                      onChange={(e) => setEmployeeEstimate(e.target.value)}
                      className={inputClass}
                    >
                      {EMPLOYEE_COUNT_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Brief description of business needs
                  </span>
                  <textarea
                    required
                    rows={3}
                    maxLength={1500}
                    value={businessNeeds}
                    onChange={(e) => setBusinessNeeds(e.target.value)}
                    placeholder="Share how your team speaks with international guests, clients, or partners..."
                    className="mt-1.5 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </label>

                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  className="hidden"
                />

                <button
                  type="submit"
                  disabled={busy}
                  data-testid="submit-business-inquiry"
                  className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
                >
                  {busy ? "Sending inquiry..." : "Submit inquiry"}
                </button>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
