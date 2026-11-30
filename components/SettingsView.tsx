"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Bell,
  Check,
  CreditCard,
  Globe2,
  LogOut,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  User,
  Volume2,
  X,
} from "lucide-react";
import { AppShell } from "./AppShell";
import { LanguagePickerList } from "./LanguageSelector";
import { UserAvatar } from "./UserAvatar";
import { formatMinutes, getPlan } from "../lib/billing";
import {
  getLanguage,
  VOICE_PROFILES,
  type LanguageCode,
  type VoiceStyle,
} from "../lib/languages";
import type { PublicAppConfig } from "../lib/config";
import {
  deleteAccount,
  fetchProfile,
  saveProfile,
  signOutAccount,
  startGoogleSignIn,
  type UserProfile,
} from "../lib/api-client";
import { useTheme, type ThemePreference } from "../lib/theme";

type SettingsCategory =
  | "general"
  | "appearance"
  | "language"
  | "account"
  | "subscription"
  | "notifications"
  | "privacy";

const CATEGORIES: readonly {
  id: SettingsCategory;
  label: string;
  icon: typeof SlidersHorizontal;
}[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "language", label: "Language", icon: Globe2 },
  { id: "account", label: "Account", icon: User },
  { id: "subscription", label: "Subscription", icon: CreditCard },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
] as const;

const THEME_CARDS: readonly {
  id: ThemePreference;
  label: string;
  description: string;
  icon: typeof Monitor;
}[] = [
  {
    id: "system",
    label: "System",
    description: "Follows your device theme automatically",
    icon: Monitor,
  },
  {
    id: "light",
    label: "Light",
    description: "Clean white workspace with Avocado Green accents",
    icon: Sun,
  },
  {
    id: "dark",
    label: "Dark",
    description: "Calm charcoal surfaces designed for low light",
    icon: Moon,
  },
] as const;

function isCategory(val: string | null): val is SettingsCategory {
  return CATEGORIES.some((c) => c.id === val);
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--text-primary)]">{label}</p>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        disabled={disabled}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
          checked ? "bg-[var(--brand)]" : "bg-[var(--border-subtle)]"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

function SettingsContent({ config }: { config: PublicAppConfig }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefersReducedMotion = useReducedMotion();
  const { theme, setTheme } = useTheme();

  const urlTab = searchParams.get("tab");
  const [selectedCategory, setSelectedCategory] = useState<SettingsCategory>(
    isCategory(urlTab) ? urlTab : "general"
  );
  const activeCategory: SettingsCategory = isCategory(urlTab)
    ? urlTab
    : selectedCategory;

  function selectCategory(id: SettingsCategory) {
    setSelectedCategory(id);
    router.replace(`/settings?tab=${id}`, { scroll: false });
  }

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [displayName, setDisplayName] = useState("");
  const [country, setCountry] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchProfile()
      .then((p) => {
        if (!alive) return;
        setProfile(p);
        setDisplayName((prev) => (prev ? prev : p.displayName));
        setCountry((prev) => (prev ? prev : p.country ?? ""));
      })
      .catch(() => {
        if (alive) setError("Could not load settings.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function patch(
    update: {
      displayName?: string;
      country?: string;
      preferredLanguage?: LanguageCode;
      voiceStyle?: VoiceStyle;
      notificationsEnabled?: boolean;
      lowBalanceAlerts?: boolean;
      paymentReceipts?: boolean;
      marketingEmails?: boolean;
    },
    confirmationText: string
  ) {
    setBusy(true);
    setError("");
    setSavedNotice("");
    try {
      if (update.preferredLanguage && typeof window !== "undefined") {
        localStorage.setItem("wl-lang", update.preferredLanguage);
      }
      const next = await saveProfile(update);
      setProfile(next);
      setDisplayName(next.displayName);
      setCountry(next.country ?? "");
      setSavedNotice(confirmationText);
      window.setTimeout(() => setSavedNotice(""), 2600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setBusy(false);
    }
  }

  async function playEarphoneCheck() {
    try {
      const ctx = new AudioContext();
      await ctx.resume();
      const buffer = ctx.createBuffer(
        1,
        Math.floor(ctx.sampleRate * 0.4),
        ctx.sampleRate
      );
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const env = Math.sin((Math.PI * i) / data.length);
        data[i] =
          0.14 * env * Math.sin((2 * Math.PI * 587.33 * i) / ctx.sampleRate);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.onended = () => {
        if (ctx.state !== "closed") void ctx.close().catch(() => {});
      };
      src.start();
      setSavedNotice("Sound check played.");
      window.setTimeout(() => setSavedNotice(""), 2400);
    } catch {
      setError("Check that your device volume is turned up.");
    }
  }

  async function handleGoogleSignIn() {
    setError("");
    try {
      await startGoogleSignIn({ next: "/settings" });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Google sign-in is unavailable."
      );
    }
  }

  async function handleSignOut() {
    setBusy(true);
    await signOutAccount();
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("wl-active-room");
    }
    router.push("/");
    router.refresh();
  }

  async function handleDelete() {
    setBusy(true);
    setError("");
    try {
      await deleteAccount();
      if (typeof window !== "undefined") {
        localStorage.removeItem("wl-lang");
        sessionStorage.removeItem("wl-active-room");
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete account.");
      setBusy(false);
    }
  }

  const activePlan = getPlan(profile?.planId);
  const currentLang = getLanguage(profile?.preferredLanguage ?? "en");

  return (
    <>
      <AppShell title="Settings" profile={profile} maxWidth="max-w-4xl">
        <motion.main
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="space-y-6"
        >
          <div className="border-b border-[var(--border-subtle)] pb-4">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Settings
            </h1>
          </div>

          {savedNotice && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-sm font-medium text-[var(--brand-text)]"
            >
              <Check className="h-4 w-4 shrink-0" strokeWidth={2.1} />
              {savedNotice}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-sm font-medium text-[var(--danger-text)]"
            >
              {error}
            </p>
          )}

          {/* Mobile Horizontal Category Selector (< 768px) */}
          <nav
            aria-label="Settings categories"
            className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 md:hidden"
          >
            {CATEGORIES.map(({ id, label, icon: Icon }) => {
              const selected = activeCategory === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectCategory(id)}
                  className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition ${
                    selected
                      ? "bg-[var(--brand-soft)] text-[var(--brand-text)] ring-1 ring-[var(--brand-border)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.85} />
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Desktop 2-Column ChatGPT Settings Layout */}
          <div className="grid gap-8 md:grid-cols-[200px_1fr] md:items-start">
            {/* Compact Desktop Category Sidebar */}
            <nav
              aria-label="Settings sections"
              className="hidden space-y-0.5 md:block"
            >
              {CATEGORIES.map(({ id, label, icon: Icon }) => {
                const selected = activeCategory === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={selected ? "page" : undefined}
                    onClick={() => selectCategory(id)}
                    className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium transition ${
                      selected
                        ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${
                        selected ? "text-[var(--brand)]" : "text-[var(--text-secondary)]"
                      }`}
                      strokeWidth={1.8}
                    />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right Active Category Panel */}
            <div className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
              {loading ? (
                <div className="space-y-4">
                  <div className="h-5 w-32 animate-pulse rounded bg-[var(--bg-surface)]" />
                  <div className="h-12 w-full animate-pulse rounded-xl bg-[var(--bg-surface)]" />
                  <div className="h-12 w-full animate-pulse rounded-xl bg-[var(--bg-surface)]" />
                </div>
              ) : (
                <>
                  {/* 1. GENERAL */}
                  {activeCategory === "general" && (
                    <section className="space-y-6">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          General
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Voice translation delivery and earphone guidance.
                        </p>
                      </div>

                      <div className="border-t border-[var(--border-subtle)] pt-5">
                        <p className="text-sm font-medium text-[var(--text-primary)]">
                          Translated voice style
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          Choose how translated voices sound in your earphones.
                        </p>
                        <div className="mt-3 grid grid-cols-3 gap-2">
                          {VOICE_PROFILES.map((v) => {
                            const selected =
                              (profile?.voiceStyle ?? "natural") === v.id;
                            return (
                              <button
                                key={v.id}
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void patch(
                                    { voiceStyle: v.id },
                                    `Voice set to ${v.label}.`
                                  )
                                }
                                className={`min-h-[42px] rounded-xl border text-xs font-medium transition ${
                                  selected
                                    ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-text)]"
                                    : "border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                                }`}
                              >
                                {v.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-5">
                        <div>
                          <p className="text-sm font-medium text-[var(--text-primary)]">
                            Earphone sound check
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            Verify audio playback through your connected earphones.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void playEarphoneCheck()}
                          className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                        >
                          <Volume2 className="h-3.5 w-3.5 text-[var(--brand)]" />
                          Test earphones
                        </button>
                      </div>

                      <div className="border-t border-[var(--border-subtle)] pt-5">
                        <p className="text-sm font-medium text-[var(--text-primary)]">
                          Quick language access
                        </p>
                        <div className="mt-2 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                          <span>
                            Currently set to{" "}
                            <strong className="text-[var(--text-primary)]">
                              {currentLang.nativeName}
                            </strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => selectCategory("language")}
                            className="font-medium text-[var(--brand-text)] hover:underline"
                          >
                            Change
                          </button>
                        </div>
                      </div>
                    </section>
                  )}

                  {/* 2. APPEARANCE */}
                  {activeCategory === "appearance" && (
                    <section className="space-y-5">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          Appearance
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Choose how WeLingo looks on this device. Your preference
                          is saved automatically.
                        </p>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        {THEME_CARDS.map(({ id, label, description, icon: Icon }) => {
                          const selected = theme === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={selected}
                              data-testid={`theme-option-${id}`}
                              onClick={() => {
                                setTheme(id);
                                setSavedNotice(`Theme set to ${label}.`);
                                window.setTimeout(() => setSavedNotice(""), 2000);
                              }}
                              className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                                selected
                                  ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              <span className="flex w-full items-center justify-between">
                                <Icon
                                  className={`h-5 w-5 ${
                                    selected
                                      ? "text-[var(--brand)]"
                                      : "text-[var(--text-secondary)]"
                                  }`}
                                  strokeWidth={1.8}
                                />
                                {selected && (
                                  <Check
                                    className="h-4 w-4 text-[var(--brand)]"
                                    strokeWidth={2.2}
                                  />
                                )}
                              </span>
                              <span className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
                                {label}
                              </span>
                              <span className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                                {description}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 3. LANGUAGE */}
                  {activeCategory === "language" && (
                    <section className="space-y-4">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          Language
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Set the language you speak and hear during WeLingo conversations.
                        </p>
                      </div>

                      <LanguagePickerList
                        value={profile?.preferredLanguage ?? "en"}
                        disabled={busy}
                        onSelect={(code) =>
                          void patch(
                            { preferredLanguage: code },
                            `Language set to ${getLanguage(code).nativeName}.`
                          )
                        }
                      />
                    </section>
                  )}

                  {/* 4. ACCOUNT */}
                  {activeCategory === "account" && (
                    <section className="space-y-6">
                      <div className="flex items-center gap-3.5">
                        <UserAvatar
                          name={profile?.displayName || "Guest"}
                          avatarUrl={profile?.avatarUrl}
                          size="lg"
                        />
                        <div className="min-w-0 flex-1">
                          <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">
                            {profile?.displayName || "Guest"}
                          </h2>
                          <p className="truncate text-xs text-[var(--text-secondary)]">
                            {profile?.email || "Guest profile"}
                          </p>
                        </div>
                        {profile?.isGuest && config.hasGoogleAuth && (
                          <button
                            type="button"
                            onClick={() => void handleGoogleSignIn()}
                            className="rounded-full bg-[var(--brand)] px-4 py-2 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                          >
                            Sign in
                          </button>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void patch(
                            { displayName, country },
                            "Display name updated."
                          );
                        }}
                        className="space-y-4 border-t border-[var(--border-subtle)] pt-5"
                      >
                        <label className="block">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">
                            Display name
                          </span>
                          <input
                            type="text"
                            maxLength={48}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            placeholder="Your name"
                            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                          />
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
                            placeholder="e.g. Tanzania"
                            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                          />
                        </label>

                        <button
                          type="submit"
                          disabled={busy}
                          className="inline-flex min-h-[42px] items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
                        >
                          Save changes
                        </button>
                      </form>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSignOut()}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[var(--border-subtle)] px-4 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                        >
                          <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
                          Sign out
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteDialogOpen(true)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--danger-text)] transition hover:bg-[var(--danger-soft)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                          Delete account
                        </button>
                      </div>
                    </section>
                  )}

                  {/* 5. SUBSCRIPTION */}
                  {activeCategory === "subscription" && (
                    <section className="space-y-5">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          Subscription &amp; minutes
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Registration is free. Translation uses purchased minutes or an active plan.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                        <div>
                          <p className="text-xs text-[var(--text-secondary)]">
                            Current plan
                          </p>
                          <p className="mt-0.5 text-base font-semibold text-[var(--text-primary)]">
                            {activePlan.name}
                          </p>
                          <p className="mt-1 text-xs text-[var(--text-secondary)]">
                            Available balance:{" "}
                            <strong className="text-[var(--brand-text)]">
                              {formatMinutes(profile?.walletSeconds ?? 0)}
                            </strong>
                          </p>
                        </div>

                        <Link
                          href="/minutes"
                          className="inline-flex min-h-[40px] items-center justify-center rounded-full bg-[var(--brand)] px-5 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                        >
                          Manage minutes &amp; plans
                        </Link>
                      </div>
                    </section>
                  )}

                  {/* 6. NOTIFICATIONS */}
                  {activeCategory === "notifications" && (
                    <section className="space-y-2">
                      <div className="pb-2">
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          Notifications
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Control which alerts and emails WeLingo sends you.
                        </p>
                      </div>

                      <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                        <ToggleRow
                          label="General notifications"
                          description="Conversation and account updates."
                          checked={profile?.notificationsEnabled !== false}
                          disabled={busy || !profile}
                          onToggle={() =>
                            void patch(
                              {
                                notificationsEnabled:
                                  profile?.notificationsEnabled === false,
                              },
                              "Notification preference saved."
                            )
                          }
                        />
                        <ToggleRow
                          label="Low-balance warnings"
                          description="Alert me when remaining minutes drop below 3 minutes."
                          checked={profile?.lowBalanceAlerts !== false}
                          disabled={busy || !profile}
                          onToggle={() =>
                            void patch(
                              {
                                lowBalanceAlerts:
                                  profile?.lowBalanceAlerts === false,
                              },
                              "Low-balance alert preference saved."
                            )
                          }
                        />
                        <ToggleRow
                          label="Payment receipts"
                          description="Send email receipts after confirmed purchases."
                          checked={profile?.paymentReceipts !== false}
                          disabled={busy || !profile}
                          onToggle={() =>
                            void patch(
                              {
                                paymentReceipts:
                                  profile?.paymentReceipts === false,
                              },
                              "Receipt preference saved."
                            )
                          }
                        />
                        <ToggleRow
                          label="Product announcements"
                          description="Occasional updates on new languages and launch milestones."
                          checked={Boolean(profile?.marketingEmails)}
                          disabled={busy || !profile}
                          onToggle={() =>
                            void patch(
                              { marketingEmails: !profile?.marketingEmails },
                              "Announcement preference saved."
                            )
                          }
                        />
                      </div>
                    </section>
                  )}

                  {/* 7. PRIVACY */}
                  {activeCategory === "privacy" && (
                    <section className="space-y-4">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--text-primary)]">
                          Privacy
                        </h2>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          Built for live spoken communication, not text archives.
                        </p>
                      </div>

                      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                        <p>
                          WeLingo conversations are temporary and never store audio
                          recordings or user transcripts. No phone number is required
                          to create or join a conversation.
                        </p>
                        <p>
                          When live translation is active, speech audio is processed
                          in real time solely to synthesize translated voices for
                          connected participants.
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs font-medium">
                        <Link
                          href="/privacy"
                          className="text-[var(--brand-text)] hover:underline"
                        >
                          Read Privacy Policy
                        </Link>
                        <Link
                          href="/terms"
                          className="text-[var(--brand-text)] hover:underline"
                        >
                          Read Terms of Service
                        </Link>
                        <Link
                          href="/support"
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          Help &amp; support
                        </Link>
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        </motion.main>
      </AppShell>

      {/* Delete Account Confirmation Dialog */}
      <AnimatePresence>
        {deleteDialogOpen && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop)] p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Delete account"
            onClick={() => setDeleteDialogOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.96, opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Delete account</h2>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setDeleteDialogOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                This permanently removes your WeLingo profile and clears your
                session from this device.
              </p>
              <div className="mt-6 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteDialogOpen(false)}
                  className="min-h-[42px] rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete()}
                  className="min-h-[42px] rounded-full bg-[var(--danger)] text-sm font-medium text-white hover:bg-[var(--danger-hover)] disabled:opacity-60"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function SettingsView({ config }: { config: PublicAppConfig }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)]">
          <div className="h-8 w-8 animate-pulse rounded-full bg-[var(--brand-soft)]" />
        </div>
      }
    >
      <SettingsContent config={config} />
    </Suspense>
  );
}
