"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

type Remaining = {
  days: number;
  hours: number;
  minutes: number;
  reached: boolean;
};

function computeRemaining(targetIso: string): Remaining {
  const diff = Date.parse(targetIso) - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, reached: true };
  }
  const totalMinutes = Math.floor(diff / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  return { days, hours, minutes, reached: false };
}

export function CountdownBadge({ targetIso }: { targetIso: string }) {
  const [remaining, setRemaining] = useState<Remaining | null>(null);

  useEffect(() => {
    const update = () => setRemaining(computeRemaining(targetIso));
    update();
    const id = window.setInterval(update, 30_000);
    return () => window.clearInterval(id);
  }, [targetIso]);

  return (
    <div
      data-testid="prelaunch-countdown"
      className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-text)]"
    >
      <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
      <span>Early access open</span>
      {remaining && !remaining.reached && (
        <span className="font-mono text-[11px] text-[var(--text-primary)]">
          · {remaining.days}d {remaining.hours}h {remaining.minutes}m
        </span>
      )}
    </div>
  );
}
