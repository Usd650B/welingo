"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Loader2, Mic, MicOff } from "lucide-react";

export type MicrophoneVisualState =
  | "connecting"
  | "idle"
  | "speaking"
  | "listening"
  | "translating"
  | "peer-speaking"
  | "muted"
  | "reconnecting"
  | "insufficient"
  | "ended";

export function ConversationMicrophone({
  state,
  level,
  statusText,
  onToggleMute,
}: {
  state: MicrophoneVisualState;
  level: number;
  statusText: string;
  onToggleMute: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const clamped = Math.max(0, Math.min(1, level));

  const isSpeaking = state === "speaking";
  const isListening =
    state === "listening" || state === "peer-speaking" || state === "translating";
  const isMuted = state === "muted" || state === "ended" || state === "insufficient";
  const isReconnecting = state === "reconnecting" || state === "connecting";

  // Concentric pulse responds strictly to actual audio amplitude when speaking
  const speakingAudioActive = isSpeaking && clamped > 0.03;
  const outerScale = speakingAudioActive ? 1 + clamped * 0.16 : 1;
  const middleScale = speakingAudioActive ? 1 + clamped * 0.11 : 1;

  // Inner circle styling per state (Avocado Green brand identity + theme-aware neutral states)
  const innerCircleClass = isSpeaking
    ? "bg-[var(--brand)] text-[var(--brand-fg)] shadow-[var(--shadow-md)]"
    : isListening
    ? "bg-[var(--brand-soft)] text-[var(--brand-text)] ring-1 ring-[var(--brand-border)]"
    : isMuted
    ? "bg-[var(--bg-surface)] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]"
    : isReconnecting
    ? "bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)]"
    : "bg-[var(--brand)] text-[var(--brand-fg)] shadow-[var(--shadow-md)] hover:bg-[var(--brand-hover)]";

  return (
    <div className="flex flex-col items-center">
      {/* Subtle concentric Soft Avocado rings around central microphone */}
      <div className="relative flex h-[188px] w-[188px] items-center justify-center sm:h-[236px] sm:w-[236px] [@media(max-height:540px)]:h-[144px] [@media(max-height:540px)]:w-[144px]">
        {/* Outer concentric ring */}
        <motion.span
          aria-hidden="true"
          animate={
            prefersReducedMotion
              ? undefined
              : isListening || state === "idle"
              ? { scale: [1, 1.05, 1], opacity: [0.65, 1, 0.65] }
              : { scale: outerScale, opacity: isMuted ? 0.25 : 0.9 }
          }
          transition={
            isListening || state === "idle"
              ? { duration: 3, repeat: Infinity, ease: "easeInOut" }
              : { duration: 0.16, ease: "easeOut" }
          }
          className="pointer-events-none absolute inset-0 rounded-full bg-[var(--brand-soft)]"
        />

        {/* Middle concentric ring */}
        <motion.span
          aria-hidden="true"
          animate={
            prefersReducedMotion
              ? undefined
              : isListening || state === "idle"
              ? { scale: [1, 1.035, 1], opacity: [0.75, 1, 0.75] }
              : { scale: middleScale, opacity: isMuted ? 0.2 : 1 }
          }
          transition={
            isListening || state === "idle"
              ? { duration: 3, repeat: Infinity, ease: "easeInOut", delay: 0.18 }
              : { duration: 0.14, ease: "easeOut" }
          }
          className="pointer-events-none absolute h-[148px] w-[148px] rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] sm:h-[188px] sm:w-[188px] [@media(max-height:540px)]:h-[116px] [@media(max-height:540px)]:w-[116px]"
        />

        {/* Inner microphone circle */}
        <motion.button
          type="button"
          whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
          onClick={onToggleMute}
          data-testid="voice-orb-button"
          aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
          aria-pressed={isMuted}
          className={`relative z-10 flex h-[106px] w-[106px] items-center justify-center rounded-full transition-colors duration-200 sm:h-[126px] sm:w-[126px] [@media(max-height:540px)]:h-[86px] [@media(max-height:540px)]:w-[86px] ${innerCircleClass}`}
        >
          {isReconnecting ? (
            <Loader2
              className={`h-10 w-10 ${
                prefersReducedMotion ? "" : "animate-spin"
              }`}
              strokeWidth={1.85}
            />
          ) : isMuted ? (
            <MicOff className="h-10 w-10" strokeWidth={1.85} />
          ) : (
            <Mic className="h-10 w-10" strokeWidth={1.85} />
          )}
        </motion.button>
      </div>

      {/* Clear Single Status Line */}
      <p
        data-testid="voice-state-label"
        role="status"
        className={`mt-6 text-[18px] font-medium tracking-[-0.02em] transition-colors ${
          isSpeaking
            ? "text-[var(--brand-text)]"
            : isMuted
            ? "text-[var(--text-muted)]"
            : isReconnecting
            ? "text-[var(--text-secondary)]"
            : "text-[var(--text-primary)]"
        }`}
      >
        {statusText}
      </p>
    </div>
  );
}
