"use client";

import { motion, useReducedMotion } from "framer-motion";
import { PhoneOff } from "lucide-react";

export function EndConversationButton({
  label = "End conversation",
  disabled = false,
  onClick,
}: {
  label?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="flex flex-col items-center gap-2">
      <motion.button
        type="button"
        whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
        disabled={disabled}
        data-testid="end-call-button"
        aria-label={label}
        onClick={onClick}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--danger)] text-white shadow-[var(--shadow-md)] transition-colors hover:bg-[var(--danger-hover)] disabled:opacity-60 sm:h-15 sm:w-15"
      >
        <PhoneOff className="h-5 w-5" strokeWidth={2} />
      </motion.button>
      <span className="text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </span>
    </div>
  );
}
