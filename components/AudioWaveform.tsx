"use client";

const BAR_PROFILE = [
  0.18, 0.28, 0.42, 0.34, 0.56, 0.48, 0.72, 0.62, 0.86, 0.76, 0.94, 0.82, 1.0,
  0.84, 0.92, 0.74, 0.86, 0.6, 0.7, 0.46, 0.54, 0.34, 0.4, 0.26, 0.18,
] as const;

/**
 * 25 rounded vertical Avocado Green bars responding strictly to real audio amplitude.
 * Settles into a calm resting line when no speech is detected.
 */
export function AudioWaveform({
  level,
  active,
  muted = false,
}: {
  level: number;
  active: boolean;
  muted?: boolean;
}) {
  const clamped = Math.max(0, Math.min(1, level));
  const hasSpeech = active && !muted && clamped > 0.03;

  return (
    <div
      className="flex h-10 w-full max-w-[260px] items-center justify-center gap-[5px]"
      role="img"
      aria-label="Audio waveform"
    >
      {BAR_PROFILE.map((weight, index) => {
        const heightPx = hasSpeech
          ? Math.max(6, Math.min(38, Math.round(6 + clamped * weight * 34)))
          : 5;

        return (
          <span
            key={index}
            className={`w-[3.5px] rounded-full bg-[var(--brand)] transition-[height,opacity] duration-100 ${
              hasSpeech
                ? "opacity-95"
                : muted
                ? "opacity-15"
                : "opacity-30"
            }`}
            style={{ height: `${heightPx}px` }}
          />
        );
      })}
    </div>
  );
}
