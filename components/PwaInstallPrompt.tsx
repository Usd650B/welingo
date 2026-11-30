"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIosHint, setIsIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;

    const frameId = window.requestAnimationFrame(() => {
      if (!active) return;
      if (localStorage.getItem("wl-pwa-dismissed") === "1") {
        setDismissed(true);
        return;
      }

      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone ===
          true;
      if (standalone) return;

      const ua = window.navigator.userAgent;
      const ios = /iPad|iPhone|iPod/.test(ua) && !("MSStream" in window);
      if (ios) {
        setIsIosHint(true);
      }
    });

    const handler = (event: Event) => {
      event.preventDefault();
      if (active) setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => {
      active = false;
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("beforeinstallprompt", handler);
    };
  }, []);

  if (dismissed || (!deferredPrompt && !isIosHint)) return null;

  function dismiss() {
    setDismissed(true);
    localStorage.setItem("wl-pwa-dismissed", "1");
  }

  async function install() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDeferredPrompt(null);
    }
  }

  return (
    <div className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text)]">
          {isIosHint ? (
            <Share className="h-4 w-4" strokeWidth={1.85} />
          ) : (
            <Download className="h-4 w-4" strokeWidth={1.85} />
          )}
        </div>
        <div>
          <p className="font-medium text-[var(--text-primary)]">
            Install WeLingo on your phone
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {isIosHint
              ? "In Safari, tap Share and choose Add to Home Screen for faster full-screen access."
              : "Add WeLingo to your home screen for quick one-tap access."}
          </p>
          {deferredPrompt && (
            <button
              type="button"
              onClick={install}
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--brand)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
              Install app
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install guidance"
        className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
