"use client";

import { QRCodeSVG } from "qrcode.react";
import { Copy, Mic, PhoneOff, QrCode, Share2, Users } from "lucide-react";
import { BrandSymbol } from "../BrandLogo";

/** Faithful miniature of Step 1: Minimal Centered Home Screen */
export function StepHomeMockup() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex h-full w-full max-w-[248px] flex-col justify-between rounded-[28px] border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4 text-center shadow-[var(--shadow-sm)]"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
          <BrandSymbol className="h-3.5 w-4" />
          WeLingo
        </span>
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[9px] font-semibold text-[var(--brand-text)]">
          DI
        </span>
      </div>

      <div className="my-4 flex flex-col items-center">
        <p className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
          Who are we talking to today?
        </p>
        <p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
          Your language is enough.
        </p>

        <div className="mt-4 flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[var(--brand-soft)]">
          <div className="flex h-[54px] w-[54px] items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-fg)]">
            <Mic className="h-5 w-5" strokeWidth={1.9} />
          </div>
        </div>
        <p className="mt-2 text-[10px] font-medium text-[var(--text-primary)]">
          Start conversation
        </p>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <span className="inline-flex items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] py-1.5 text-[10px] font-medium text-[var(--text-primary)]">
          <QrCode className="h-3 w-3 text-[var(--brand)]" />
          Scan QR
        </span>
        <span className="inline-flex items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] py-1.5 text-[10px] font-medium text-[var(--text-primary)]">
          <Users className="h-3 w-3 text-[var(--brand)]" />
          Group talk
        </span>
      </div>
    </div>
  );
}

/** Faithful miniature of Step 2: QR Invitation Screen */
export function StepQrMockup() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex h-full w-full max-w-[248px] flex-col justify-between rounded-[28px] border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4 text-center shadow-[var(--shadow-sm)]"
    >
      <div className="flex justify-center">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
          <BrandSymbol className="h-3.5 w-4" />
          WeLingo
        </span>
      </div>

      <div className="my-3">
        <p className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
          Let&apos;s talk.
        </p>
        <p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
          Scan this code to start a conversation.
        </p>

        <div className="mx-auto mt-3 inline-block rounded-2xl border border-[var(--border-subtle)] bg-white p-2.5">
          <QRCodeSVG
            value="https://welingo.app/join/preview"
            size={104}
            level="M"
            fgColor="#171717"
            bgColor="#FFFFFF"
          />
        </div>

        <p className="mt-2.5 inline-flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand)]" />
          Waiting for someone to connect...
        </p>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <span className="inline-flex items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] py-1.5 text-[10px] font-medium text-[var(--text-primary)]">
          <Copy className="h-3 w-3" />
          Copy link
        </span>
        <span className="inline-flex items-center justify-center gap-1 rounded-full bg-[var(--brand)] py-1.5 text-[10px] font-medium text-[var(--brand-fg)]">
          <Share2 className="h-3 w-3" />
          Share link
        </span>
      </div>
    </div>
  );
}

/** Faithful miniature of Step 3: Active Voice Screen */
export function StepSpeakMockup() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex h-full w-full max-w-[248px] flex-col justify-between rounded-[28px] border border-[var(--brand-border)] bg-[var(--bg-main)] p-4 text-center shadow-[var(--shadow-sm)]"
    >
      <div>
        <p className="text-[11px] font-semibold text-[var(--brand-text)]">
          WeLingo
        </p>
        <p className="mt-2.5 text-[10px] text-[var(--text-secondary)]">
          You&apos;re speaking with
        </p>
        <p className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
          Kelvin
        </p>
        <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-[var(--brand-text)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand)]" />
          Connected
        </p>
      </div>

      <div className="my-3 flex flex-col items-center">
        <div className="flex h-[90px] w-[90px] items-center justify-center rounded-full bg-[var(--brand-soft)]">
          <div className="flex h-[70px] w-[70px] items-center justify-center rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)]">
            <div className="flex h-[48px] w-[48px] items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-fg)]">
              <Mic className="h-5 w-5" strokeWidth={1.9} />
            </div>
          </div>
        </div>

        <p className="mt-2.5 text-[11px] font-medium text-[var(--brand-text)]">
          You&apos;re speaking
        </p>

        <div className="mt-2 flex h-4 items-center justify-center gap-[3px]">
          {[5, 9, 13, 16, 12, 15, 11, 7, 10, 14, 9, 6].map((h, i) => (
            <span
              key={i}
              className="w-[2.5px] rounded-full bg-[var(--brand)]"
              style={{ height: `${h}px` }}
            />
          ))}
        </div>
      </div>

      <div className="flex justify-center">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--danger)] text-white">
          <PhoneOff className="h-3.5 w-3.5" strokeWidth={2} />
        </span>
      </div>
    </div>
  );
}
