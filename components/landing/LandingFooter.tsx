"use client";

import Link from "next/link";
import { BrandLogo } from "../BrandLogo";

export function LandingFooter({
  onTalkToSales,
}: {
  onTalkToSales?: () => void;
}) {
  return (
    <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-6xl px-5 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <BrandLogo href="/" size="sm" />
            <p className="mt-3 max-w-xs text-sm text-[var(--text-secondary)]">
              One conversation. Many languages.
            </p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--text-muted)]">
              Real-time multilingual voice communication using your own
              smartphone and ordinary earphones.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <p className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
                Product
              </p>
              <ul className="mt-3 space-y-2 text-sm text-[var(--text-secondary)]">
                <li>
                  <Link
                    href="/#how-it-works"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    How it works
                  </Link>
                </li>
                <li>
                  <Link
                    href="/#languages"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Languages
                  </Link>
                </li>
                <li>
                  <Link
                    href="/pricing"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Pricing
                  </Link>
                </li>
                <li>
                  <Link
                    href="/#business"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Business
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
                Support
              </p>
              <ul className="mt-3 space-y-2 text-sm text-[var(--text-secondary)]">
                <li>
                  <Link
                    href="/login"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Sign in
                  </Link>
                </li>
                <li>
                  <Link
                    href="/#faq"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    FAQ
                  </Link>
                </li>
                <li>
                  {onTalkToSales ? (
                    <button
                      type="button"
                      onClick={onTalkToSales}
                      className="inline-flex min-h-[32px] items-center text-left transition hover:text-[var(--text-primary)]"
                    >
                      Contact sales
                    </button>
                  ) : (
                    <Link
                      href="/support"
                      className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                    >
                      Contact sales
                    </Link>
                  )}
                </li>
                <li>
                  <Link
                    href="/support"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Support
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="text-xs font-semibold tracking-wider text-[var(--text-primary)] uppercase">
                Legal
              </p>
              <ul className="mt-3 space-y-2 text-sm text-[var(--text-secondary)]">
                <li>
                  <Link
                    href="/privacy"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Privacy policy
                  </Link>
                </li>
                <li>
                  <Link
                    href="/terms"
                    className="inline-flex min-h-[32px] items-center transition hover:text-[var(--text-primary)]"
                  >
                    Terms of service
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-[var(--border-subtle)] pt-6 text-xs text-[var(--text-muted)] sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} WeLingo. All rights reserved.</p>
          <p>Free registration. Paid translation.</p>
        </div>
      </div>
    </footer>
  );
}
