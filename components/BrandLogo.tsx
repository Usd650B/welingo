"use client";

import { useId } from "react";
import Link from "next/link";

export function BrandSymbol({
  className = "h-7 w-9",
  title = "WeLingo",
}: {
  className?: string;
  title?: string;
}) {
  const clipId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 52"
      fill="none"
      className={className}
      role="img"
      aria-label={title}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M15 4H31A11 11 0 0 1 42 15V22A11 11 0 0 1 31 33H18L9.2 40.2C8.1 41.1 6.7 40.2 7 38.8L8.6 31.8A11 11 0 0 1 4 22.8V15A11 11 0 0 1 15 4Z" />
        </clipPath>
      </defs>
      {/* Left voice bubble — Primary Avocado Green */}
      <path
        fill="#568203"
        d="M15 4H31A11 11 0 0 1 42 15V22A11 11 0 0 1 31 33H18L9.2 40.2C8.1 41.1 6.7 40.2 7 38.8L8.6 31.8A11 11 0 0 1 4 22.8V15A11 11 0 0 1 15 4Z"
      />
      {/* Right voice bubble — Fresh Avocado */}
      <path
        fill="#A8C66C"
        d="M33 14H49A11 11 0 0 1 60 25V31.8A11 11 0 0 1 55.4 40.8L57 47.8C57.3 49.2 55.9 50.1 54.8 49.2L46 42H33A11 11 0 0 1 22 31V25A11 11 0 0 1 33 14Z"
      />
      {/* Overlap — Dark Avocado */}
      <path
        clipPath={`url(#${clipId})`}
        fill="#344D16"
        d="M33 14H49A11 11 0 0 1 60 25V31.8A11 11 0 0 1 55.4 40.8L57 47.8C57.3 49.2 55.9 50.1 54.8 49.2L46 42H33A11 11 0 0 1 22 31V25A11 11 0 0 1 33 14Z"
      />
      {/* Crisp white waveform bars */}
      <g stroke="#FFFFFF" strokeWidth="3.1" strokeLinecap="round">
        <line x1="18.5" y1="20" x2="18.5" y2="27" />
        <line x1="25.25" y1="15.5" x2="25.25" y2="31.5" />
        <line x1="32" y1="12.5" x2="32" y2="34.5" />
        <line x1="38.75" y1="16.5" x2="38.75" y2="30.5" />
        <line x1="45.5" y1="20" x2="45.5" y2="27" />
      </g>
    </svg>
  );
}

export function BrandLogo({
  href = "/",
  size = "md",
  showTagline = false,
  showSymbol = true,
}: {
  href?: string | null;
  theme?: "light" | "dark";
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
  showSymbol?: boolean;
}) {
  const iconClass =
    size === "lg" ? "h-9 w-11" : size === "sm" ? "h-6 w-7" : "h-7 w-9";
  const textClass =
    size === "lg"
      ? "text-[22px] tracking-[-0.03em]"
      : size === "sm"
      ? "text-[16px] tracking-[-0.025em]"
      : "text-[18px] tracking-[-0.03em]";

  const content = (
    <span className="inline-flex items-center gap-2">
      {showSymbol && <BrandSymbol className={iconClass} />}
      <span className="flex flex-col leading-none">
        <span className={`font-semibold ${textClass} text-[var(--text-primary)]`}>
          WeLingo
        </span>
        {showTagline && (
          <span className="mt-1 text-xs font-normal tracking-normal text-[var(--text-secondary)]">
            One conversation. Many languages.
          </span>
        )}
      </span>
    </span>
  );

  if (!href) return content;

  return (
    <Link
      href={href}
      aria-label="WeLingo home"
      className="inline-flex items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4"
    >
      {content}
    </Link>
  );
}
