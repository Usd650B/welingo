"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ChevronLeft,
  Mic,
  MoreHorizontal,
  PhoneOff,
  Waves,
} from "lucide-react";

const BAR_WEIGHTS = [
  0.22, 0.34, 0.48, 0.62, 0.78, 0.9, 1.0, 0.86, 0.72, 0.84, 0.96, 0.82, 0.68,
  0.54, 0.4, 0.3, 0.22,
] as const;

type DemoPair = {
  id: string;
  badge: string;
  caption: string;
  left: { peerName: string; language: string; rtl?: boolean };
  right: { peerName: string; language: string; rtl?: boolean };
};

const DEMO_PAIRS: readonly DemoPair[] = [
  {
    id: "en-sw",
    badge: "EN ↔ SW",
    caption: "English and Kiswahili",
    left: { peerName: "Kelvin", language: "English" },
    right: { peerName: "DIOF", language: "Kiswahili" },
  },
  {
    id: "fr-sw",
    badge: "FR ↔ SW",
    caption: "Français and Kiswahili",
    left: { peerName: "Claire", language: "Français" },
    right: { peerName: "Juma", language: "Kiswahili" },
  },
  {
    id: "ar-en",
    badge: "AR ↔ EN",
    caption: "Arabic and English",
    left: { peerName: "Omar", language: "العربية", rtl: true },
    right: { peerName: "Sarah", language: "English" },
  },
  {
    id: "pt-en",
    badge: "PT ↔ EN",
    caption: "Português and English",
    left: { peerName: "Mateo", language: "Português" },
    right: { peerName: "Amina", language: "English" },
  },
];

function MiniPhoneFrame({
  peerName,
  language,
  rtl,
  mode,
  tick,
  reducedMotion,
}: {
  peerName: string;
  language: string;
  rtl?: boolean;
  mode: "speaking" | "listening";
  tick: number;
  reducedMotion: boolean;
}) {
  const isSpeaking = mode === "speaking";

  return (
    <div
      className={`relative mx-auto w-full max-w-[236px] rounded-[32px] border bg-[var(--bg-main)] p-4 text-[var(--text-primary)] transition-colors duration-300 ${
        isSpeaking
          ? "border-[var(--brand-border)] shadow-[var(--shadow-md)]"
          : "border-[var(--border-subtle)] shadow-[var(--shadow-sm)]"
      }`}
    >
      {/* Subtle top speaker notch */}
      <div
        aria-hidden="true"
        className="mx-auto mb-3 h-1 w-12 rounded-full bg-[var(--border-subtle)]"
      />

      {/* Call top bar */}
      <div className="flex items-center justify-between text-[var(--text-muted)]">
        <ChevronLeft className="h-4 w-4" strokeWidth={1.85} />
        <span className="text-[12px] font-semibold tracking-[-0.02em] text-[var(--brand-text)]">
          WeLingo
        </span>
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.85} />
      </div>

      {/* Participant identity */}
      <div className="mt-4 text-center">
        <p className="text-[10px] text-[var(--text-secondary)]">
          You&apos;re speaking with
        </p>
        <p className="mt-0.5 text-[19px] leading-tight font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          {peerName}
        </p>
        <p className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-medium text-[var(--brand-text)]">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-[var(--brand)]"
          />
          Connected
        </p>
      </div>

      {/* Central Concentric Avocado Microphone */}
      <div className="mt-5 flex flex-col items-center">
        <div className="relative flex h-[112px] w-[112px] items-center justify-center">
          <motion.span
            aria-hidden="true"
            animate={
              reducedMotion
                ? undefined
                : isSpeaking
                ? { scale: [1, 1.1, 1], opacity: [0.65, 1, 0.65] }
                : { scale: [1, 1.04, 1], opacity: [0.45, 0.8, 0.45] }
            }
            transition={{
              duration: isSpeaking ? 1.8 : 2.8,
              repeat: Infinity,
              ease: "easeInOut",
            }}
            className="absolute inset-0 rounded-full bg-[var(--brand-soft)]"
          />
          <motion.span
            aria-hidden="true"
            animate={
              reducedMotion
                ? undefined
                : isSpeaking
                ? { scale: [1, 1.06, 1] }
                : { scale: [1, 1.02, 1] }
            }
            transition={{
              duration: isSpeaking ? 1.8 : 2.8,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 0.12,
            }}
            className="absolute h-[88px] w-[88px] rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)]"
          />
          <span
            className={`relative z-10 flex h-[62px] w-[62px] items-center justify-center rounded-full transition-colors duration-300 ${
              isSpeaking
                ? "bg-[var(--brand)] text-[var(--brand-fg)]"
                : "border border-[var(--brand-border)] bg-[var(--bg-main)] text-[var(--brand-text)]"
            }`}
          >
            <Mic className="h-6 w-6" strokeWidth={1.85} />
          </span>
        </div>

        <p
          className={`mt-3 text-[12px] font-medium ${
            isSpeaking
              ? "text-[var(--brand-text)]"
              : "text-[var(--text-primary)]"
          }`}
        >
          {isSpeaking ? "You're speaking" : "Listening..."}
        </p>
        <p
          dir={rtl ? "rtl" : "ltr"}
          className="mt-0.5 text-[11px] text-[var(--text-secondary)]"
        >
          {language}
        </p>

        {/* Active Avocado Waveform */}
        <div
          aria-hidden="true"
          className="mt-3 flex h-7 items-center justify-center gap-[3px]"
        >
          {BAR_WEIGHTS.map((w, idx) => {
            const phase = Math.abs(Math.sin(tick * 0.55 + idx * 0.65));
            const height = reducedMotion
              ? isSpeaking
                ? Math.round(6 + w * 14)
                : Math.round(4 + w * 6)
              : isSpeaking
              ? Math.round(5 + w * (8 + phase * 14))
              : Math.round(4 + w * (4 + phase * 7));

            return (
              <span
                key={idx}
                className={`w-[3px] rounded-full transition-[height] duration-150 ease-out ${
                  isSpeaking
                    ? "bg-[var(--brand)] opacity-95"
                    : "bg-[var(--brand)] opacity-40"
                }`}
                style={{ height: `${height}px` }}
              />
            );
          })}
        </div>
      </div>

      {/* Red End Button */}
      <div className="mt-5 flex flex-col items-center">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--danger)] text-white"
        >
          <PhoneOff className="h-4 w-4" strokeWidth={1.9} />
        </span>
      </div>
    </div>
  );
}

export function ConnectedPhonesDemo() {
  const prefersReducedMotion = useReducedMotion();
  const [tick, setTick] = useState(0);
  const [pairIndex, setPairIndex] = useState(0);
  const [activeSide, setActiveSide] = useState<"left" | "right">("left");

  useEffect(() => {
    if (prefersReducedMotion) return;
    const waveId = window.setInterval(() => {
      setTick((t) => (t + 1) % 1000);
    }, 180);
    const turnId = window.setInterval(() => {
      setActiveSide((side) => (side === "left" ? "right" : "left"));
    }, 4200);
    return () => {
      window.clearInterval(waveId);
      window.clearInterval(turnId);
    };
  }, [prefersReducedMotion]);

  const pair = DEMO_PAIRS[pairIndex] ?? DEMO_PAIRS[0];

  return (
    <div
      aria-label="Simulated two-phone WeLingo conversation demonstration"
      className="relative mx-auto w-full max-w-[560px]"
    >
      <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
        <MiniPhoneFrame
          peerName={pair.left.peerName}
          language={pair.left.language}
          rtl={pair.left.rtl}
          mode={activeSide === "left" ? "speaking" : "listening"}
          tick={tick}
          reducedMotion={Boolean(prefersReducedMotion)}
        />

        {/* Minimal connection bridge */}
        <div className="flex flex-col items-center justify-center py-1 sm:py-0">
          <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-1.5 shadow-[var(--shadow-sm)]">
            <span
              className={`h-2 w-2 rounded-full transition-colors ${
                activeSide === "left"
                  ? "bg-[var(--brand)]"
                  : "bg-[var(--border-subtle)]"
              }`}
            />
            <Waves
              className="h-3.5 w-3.5 text-[var(--text-primary)]"
              strokeWidth={1.9}
            />
            <span className="text-[11px] font-semibold tracking-tight text-[var(--text-primary)]">
              {pair.badge}
            </span>
            <span
              className={`h-2 w-2 rounded-full transition-colors ${
                activeSide === "right"
                  ? "bg-[var(--brand)]"
                  : "bg-[var(--border-subtle)]"
              }`}
            />
          </div>
          <div
            aria-hidden="true"
            className="mt-2 hidden h-px w-12 bg-[var(--border-subtle)] sm:block"
          />
        </div>

        <MiniPhoneFrame
          peerName={pair.right.peerName}
          language={pair.right.language}
          rtl={pair.right.rtl}
          mode={activeSide === "right" ? "speaking" : "listening"}
          tick={tick + 3}
          reducedMotion={Boolean(prefersReducedMotion)}
        />
      </div>

      {/* Interactive language pair pills */}
      <div
        role="group"
        aria-label="Preview language pairs"
        className="mt-5 flex flex-wrap items-center justify-center gap-1.5"
      >
        {DEMO_PAIRS.map((item, idx) => {
          const selected = idx === pairIndex;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setPairIndex(idx);
                setActiveSide("left");
              }}
              className={`min-h-[32px] rounded-full px-3 text-[11px] font-medium transition ${
                selected
                  ? "bg-[var(--brand)] text-[var(--brand-fg)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {item.badge}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-center text-xs text-[var(--text-muted)]">
        Simulated product demonstration · Real-time voice translation between{" "}
        {pair.caption}
      </p>
    </div>
  );
}
