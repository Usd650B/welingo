"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronRight, Clock, Languages, Search, X } from "lucide-react";
import {
  getLanguage,
  GLOBAL_LANGUAGES,
  isLanguageCode,
  REGION_LABELS,
  searchLanguages,
  type LanguageCode,
  type LanguageInfo,
  type LanguageRegion,
} from "../lib/languages";

const RECENT_LANGS_KEY = "wl-recent-langs";

function loadRecentLanguageCodes(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_LANGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is string => isLanguageCode(c)).slice(0, 5);
  } catch {
    return [];
  }
}

export function rememberRecentLanguage(code: LanguageCode) {
  if (typeof window === "undefined" || !isLanguageCode(code)) return;
  try {
    const prev = loadRecentLanguageCodes().filter((c) => c !== code);
    window.localStorage.setItem(
      RECENT_LANGS_KEY,
      JSON.stringify([code, ...prev].slice(0, 5))
    );
  } catch {
    /* ignore storage limits */
  }
}

const REGION_TABS: readonly { id: LanguageRegion | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "africa", label: REGION_LABELS.africa },
  { id: "europe", label: REGION_LABELS.europe },
  { id: "asia", label: REGION_LABELS.asia },
  { id: "middle_east", label: REGION_LABELS.middle_east },
  { id: "americas", label: REGION_LABELS.americas },
  { id: "oceania", label: REGION_LABELS.oceania },
];

export function LanguagePickerList({
  value,
  languages = GLOBAL_LANGUAGES,
  verifiedCodes,
  disabled = false,
  onSelect,
}: {
  value: LanguageCode | null;
  languages?: readonly LanguageInfo[];
  /** Optional list of currently verified live output language codes. */
  verifiedCodes?: readonly string[];
  disabled?: boolean;
  onSelect: (lang: LanguageCode) => void;
}) {
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState<LanguageRegion | "all">("all");
  const [recentCodes, setRecentCodes] = useState<string[]>(() =>
    loadRecentLanguageCodes()
  );

  const availablePool = useMemo(() => {
    if (!verifiedCodes || verifiedCodes.length === 0) return languages;
    const set = new Set(verifiedCodes);
    const filtered = languages.filter((l) => set.has(l.code));
    return filtered.length > 0 ? filtered : languages;
  }, [languages, verifiedCodes]);

  const recentLanguages = useMemo(() => {
    if (query.trim() || region !== "all") return [];
    const byCode = new Map(availablePool.map((l) => [l.code, l]));
    return recentCodes
      .map((c) => byCode.get(c))
      .filter((l): l is LanguageInfo => Boolean(l));
  }, [availablePool, recentCodes, query, region]);

  const filtered = useMemo(
    () => searchLanguages(query, availablePool, region),
    [query, availablePool, region]
  );

  function choose(code: LanguageCode) {
    rememberRecentLanguage(code);
    setRecentCodes(loadRecentLanguageCodes());
    onSelect(code);
  }

  return (
    <div className="space-y-3">
      {/* Search input */}
      <label className="relative block">
        <span className="sr-only">Search languages</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
          strokeWidth={1.85}
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search language or country…"
          data-testid="language-search-input"
          className="min-h-[42px] w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pr-4 pl-10 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:bg-[var(--bg-main)] focus:outline-none"
        />
      </label>

      {/* Regional filter pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {REGION_TABS.map((tab) => {
          const active = region === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRegion(tab.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "bg-[var(--brand)] text-[var(--brand-fg)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Recently used */}
      {recentLanguages.length > 0 && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 px-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)] uppercase">
            <Clock className="h-3 w-3" />
            Recently used
          </p>
          <div className="flex flex-wrap gap-1.5">
            {recentLanguages.map((lang) => {
              const selected = lang.code === value;
              return (
                <button
                  key={lang.code}
                  type="button"
                  disabled={disabled}
                  dir={lang.rtl ? "rtl" : "ltr"}
                  onClick={() => choose(lang.code)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                    selected
                      ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span>{lang.nativeName}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filtered language list */}
      <div className="max-h-[46vh] space-y-1 overflow-y-auto pr-0.5">
        {filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
            No matching language found.
          </p>
        ) : (
          filtered.map((lang) => {
            const selected = lang.code === value;
            return (
              <button
                key={lang.code}
                type="button"
                disabled={disabled}
                dir={lang.rtl ? "rtl" : "ltr"}
                data-testid={`lang-option-${lang.code}`}
                onClick={() => choose(lang.code)}
                className={`flex min-h-[50px] w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition disabled:opacity-60 ${
                  selected
                    ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                    : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="min-w-0">
                  <span className="block truncate text-[15px] font-medium text-[var(--text-primary)]">
                    {lang.nativeName}
                  </span>
                  <span
                    dir="ltr"
                    className="block truncate text-xs text-[var(--text-secondary)]"
                  >
                    {lang.englishName}
                  </span>
                </div>
                {selected && (
                  <Check
                    className="h-5 w-5 shrink-0 text-[var(--brand)]"
                    strokeWidth={2}
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function LanguageSelector({
  value,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  verifiedCodes,
  onChange,
}: {
  value: LanguageCode;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  hideTrigger?: boolean;
  verifiedCodes?: readonly string[];
  onChange: (lang: LanguageCode) => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };
  const current = getLanguage(value);

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          disabled={disabled}
          data-testid="language-selector-row"
          onClick={() => setOpen(true)}
          className="flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 py-3 text-left transition hover:bg-[var(--bg-hover)] disabled:opacity-60"
        >
          <span className="flex items-center gap-3">
            <Languages
              className="h-[18px] w-[18px] text-[var(--brand)]"
              strokeWidth={1.85}
            />
            <span className="text-sm font-medium text-[var(--text-primary)]">
              My language
            </span>
          </span>

          <span className="flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
            <span dir={current.rtl ? "rtl" : "ltr"}>{current.nativeName}</span>
            <ChevronRight
              className="h-4 w-4 text-[var(--text-muted)]"
              strokeWidth={1.8}
            />
          </span>
        </button>
      )}

      <AnimatePresence>
        {open && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Choose your language"
            onClick={() => setOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { y: 24, opacity: 0.9 }}
              animate={{ y: 0, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { y: 24, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[440px] rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl"
              style={{
                paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Preferred language
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Speak and hear conversations in your language.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close language selector"
                  onClick={() => setOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-5 w-5" strokeWidth={1.8} />
                </button>
              </div>

              <LanguagePickerList
                value={value}
                verifiedCodes={verifiedCodes}
                disabled={disabled}
                onSelect={(lang) => {
                  onChange(lang);
                  setOpen(false);
                }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
