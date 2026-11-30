"use client";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "W";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function UserAvatar({
  name,
  avatarUrl,
  size = "md",
  className = "",
}: {
  name: string;
  avatarUrl?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const dim =
    size === "lg"
      ? "h-12 w-12 text-base"
      : size === "xs"
      ? "h-6 w-6 text-[10px]"
      : size === "sm"
      ? "h-8 w-8 text-xs"
      : "h-9 w-9 text-xs";

  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt={name || "Profile"}
        referrerPolicy="no-referrer"
        className={`${dim} shrink-0 rounded-full object-cover ring-1 ring-[var(--border-subtle)] ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] font-semibold text-[var(--brand-text)] ring-1 ring-[var(--brand-border)] ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}
