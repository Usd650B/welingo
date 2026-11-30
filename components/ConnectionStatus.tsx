"use client";

export type ConnectionVisualState =
  | "connected"
  | "connecting"
  | "reconnecting";

export function ConnectionStatus({
  status,
}: {
  status: ConnectionVisualState;
}) {
  const label =
    status === "reconnecting"
      ? "Reconnecting..."
      : status === "connecting"
      ? "Connecting..."
      : "Connected";

  const dotClass =
    status === "connected"
      ? "bg-[var(--brand)]"
      : status === "connecting"
      ? "bg-[var(--text-muted)] animate-pulse"
      : "bg-amber-500 animate-pulse";

  const textClass =
    status === "connected"
      ? "text-[var(--brand-text)]"
      : status === "reconnecting"
      ? "text-[var(--warning-text)]"
      : "text-[var(--text-secondary)]";

  return (
    <p
      data-testid="connection-status"
      className={`mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium ${textClass}`}
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${dotClass}`}
      />
      <span>{label}</span>
    </p>
  );
}
