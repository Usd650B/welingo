"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  ChevronLeft,
  Copy,
  MessageCircle,
  Share2,
  Smartphone,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";

export function QRInvitationCard({
  inviteToken,
  hostName,
  canSponsor = false,
  sponsorshipEnabled = false,
  onToggleSponsor,
  busy = false,
  onBack,
}: {
  inviteToken: string;
  hostName?: string;
  canSponsor?: boolean;
  sponsorshipEnabled?: boolean;
  onToggleSponsor?: (enabled: boolean) => void;
  busy?: boolean;
  onBack: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const inviteUrl = `${origin}/join/${inviteToken}`;
  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const shareText = `Let's talk on WeLingo: ${inviteUrl}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const smsUrl = `sms:?body=${encodeURIComponent(shareText)}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked on non-HTTPS context
    }
  }

  async function shareLink() {
    if (!canNativeShare) {
      await copyLink();
      return;
    }
    try {
      await navigator.share({
        title: "Let's talk on WeLingo",
        text: `${hostName || "Someone"} wants to talk with you on WeLingo.`,
        url: inviteUrl,
      });
    } catch {
      // User dismissed native share sheet
    }
  }

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-[var(--bg-main)] text-[var(--text-primary)]"
      style={{
        paddingTop: "max(0.75rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
      }}
    >
      {/* Top Bar */}
      <header className="mx-auto grid w-full max-w-[440px] shrink-0 grid-cols-[44px_1fr_44px] items-center px-4 py-1.5 sm:px-5">
        <button
          type="button"
          disabled={busy}
          onClick={onBack}
          aria-label="Back to home"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={1.85} />
        </button>

        <div className="flex justify-center">
          <BrandLogo href={null} size="sm" />
        </div>

        <span aria-hidden="true" />
      </header>

      {/* Main Centered QR Content */}
      <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col items-center justify-center px-5 py-4 text-center sm:px-6">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[32px]">
          Let&apos;s talk.
        </h1>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)] sm:text-[15px]">
          Scan this code to start a conversation.
        </p>

        {/* High-contrast pure white quiet-zone QR surface (preserved in Dark Mode) */}
        <div className="mt-6 w-full max-w-[264px] rounded-[24px] border border-[var(--border-subtle)] bg-white p-5 shadow-[var(--shadow-sm)] sm:max-w-[280px] sm:p-6">
          <div className="mx-auto aspect-square w-full max-w-[220px]">
            <QRCodeSVG
              value={inviteUrl}
              size={220}
              style={{ width: "100%", height: "100%" }}
              level="M"
              fgColor="#171717"
              bgColor="#FFFFFF"
              includeMargin
            />
          </div>
          {hostName && hostName !== "Host" && (
            <p className="mt-2.5 text-xs font-medium text-[#676767]">
              {hostName}
            </p>
          )}
        </div>

        <p data-testid="invite-url" className="sr-only">
          {inviteUrl}
        </p>

        {/* Explicit optional sponsorship toggle (OFF by default) */}
        {canSponsor && onToggleSponsor && (
          <div className="mt-5 flex w-full max-w-[320px] items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-left">
            <div>
              <p className="text-xs font-medium text-[var(--text-primary)]">
                Sponsor guest&apos;s minutes
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Optional · Use your minutes to cover their translation
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Sponsor guest minutes"
              aria-checked={sponsorshipEnabled}
              onClick={() => onToggleSponsor(!sponsorshipEnabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                sponsorshipEnabled
                  ? "bg-[var(--brand)]"
                  : "bg-[var(--border-subtle)]"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                  sponsorshipEnabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        )}

        {/* Calm waiting indicator */}
        <div className="mt-6 inline-flex items-center gap-2.5 text-sm text-[var(--text-secondary)]">
          <span className="relative flex h-2.5 w-2.5">
            {!prefersReducedMotion && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--brand)] opacity-60" />
            )}
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--brand)]" />
          </span>
          <span>Waiting for someone to connect...</span>
        </div>
      </main>

      {/* Bottom Pill Actions: Copy link, Share link, Cancel */}
      <footer className="mx-auto w-full max-w-[440px] shrink-0 px-5 sm:px-6">
        <div className="grid grid-cols-2 gap-2.5">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
            onClick={() => void copyLink()}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            {copied ? (
              <>
                <Check
                  className="h-4 w-4 text-[var(--brand)]"
                  strokeWidth={2}
                />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" strokeWidth={1.8} />
                Copy link
              </>
            )}
          </motion.button>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
            onClick={() => void shareLink()}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-4 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            <Share2 className="h-4 w-4" strokeWidth={1.85} />
            Share link
          </motion.button>
        </div>

        <div className="mt-3 flex items-center justify-center gap-5 text-xs text-[var(--text-secondary)]">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-1.5 transition hover:text-[var(--text-primary)]"
          >
            <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.8} />
            WhatsApp
          </a>
          <span aria-hidden="true" className="text-[var(--border-subtle)]">
            ·
          </span>
          <a
            href={smsUrl}
            className="inline-flex min-h-[40px] items-center gap-1.5 transition hover:text-[var(--text-primary)]"
          >
            <Smartphone className="h-3.5 w-3.5" strokeWidth={1.8} />
            SMS
          </a>
          <span aria-hidden="true" className="text-[var(--border-subtle)]">
            ·
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onBack}
            className="inline-flex min-h-[40px] items-center font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
        </div>
      </footer>
    </motion.div>
  );
}
