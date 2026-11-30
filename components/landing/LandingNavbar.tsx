"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Menu, Moon, Sun, X } from "lucide-react";
import { BrandLogo } from "../BrandLogo";
import type { LaunchStage } from "../../lib/config";
import { useTheme } from "../../lib/theme";

const NAV_LINKS = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#use-cases", label: "Use cases" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/#business", label: "Business" },
] as const;

export type SignedInNavUser = {
  firstName: string;
  avatarUrl: string | null;
};

export function LandingNavbar({
  launchStage,
  onPrimaryAction,
  signedInUser,
}: {
  launchStage: LaunchStage;
  onPrimaryAction?: () => void;
  signedInUser?: SignedInNavUser | null;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const primaryLabel = signedInUser
    ? "Open app"
    : launchStage === "prelaunch"
    ? "Get early access"
    : "Get started";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const initial = signedInUser?.firstName?.slice(0, 1).toUpperCase() || "W";

  return (
    <header
      className={`sticky top-0 z-30 border-b backdrop-blur-xl transition-colors duration-200 ${
        scrolled
          ? "border-[var(--border-subtle)] bg-[var(--bg-main)]/95"
          : "border-transparent bg-[var(--bg-main)]/85"
      }`}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <BrandLogo href="/" size="sm" />

        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-1 md:flex"
        >
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-full px-3.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Minimal theme toggle (CSS dark: classes prevent SSR hydration mismatch) */}
          <button
            type="button"
            aria-label="Toggle color theme"
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Sun
              className="hidden h-[18px] w-[18px] dark:block"
              strokeWidth={1.8}
            />
            <Moon
              className="block h-[18px] w-[18px] dark:hidden"
              strokeWidth={1.8}
            />
          </button>

          {signedInUser ? (
            <Link
              href="/talk"
              data-testid="nav-primary-cta"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--brand)] py-1 pr-4 pl-1.5 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:text-sm"
            >
              <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-black/15 text-xs font-semibold">
                {signedInUser.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={signedInUser.avatarUrl}
                    alt={signedInUser.firstName}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initial
                )}
              </span>
              <span>{primaryLabel}</span>
              <ArrowRight className="hidden h-3.5 w-3.5 sm:inline" strokeWidth={2} />
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden min-h-[40px] items-center rounded-full px-3.5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] sm:inline-flex"
              >
                Log in
              </Link>

              {launchStage === "prelaunch" && onPrimaryAction ? (
                <button
                  type="button"
                  onClick={onPrimaryAction}
                  data-testid="nav-primary-cta"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:px-5 sm:text-sm"
                >
                  {primaryLabel}
                </button>
              ) : (
                <Link
                  href="/talk"
                  data-testid="nav-primary-cta"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:px-5 sm:text-sm"
                >
                  {primaryLabel}
                </Link>
              )}
            </>
          )}

          {/* Mobile compact menu toggle */}
          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] md:hidden"
          >
            {menuOpen ? (
              <X className="h-5 w-5" strokeWidth={1.8} />
            ) : (
              <Menu className="h-5 w-5" strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer Menu */}
      <AnimatePresence>
        {menuOpen && (
          <motion.nav
            aria-label="Mobile menu"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden border-t border-[var(--border-subtle)] bg-[var(--bg-main)] md:hidden"
          >
            <div className="flex flex-col space-y-1 px-5 py-4">
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                >
                  {item.label}
                </Link>
              ))}
              {signedInUser ? (
                <Link
                  href="/talk"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--brand-text)] transition hover:bg-[var(--brand-soft)]"
                >
                  Open WeLingo ({signedInUser.firstName})
                </Link>
              ) : (
                <Link
                  href="/login"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  Log in
                </Link>
              )}
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
