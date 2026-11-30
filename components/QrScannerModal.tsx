"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Camera, QrCode, X } from "lucide-react";

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
};

export function QrScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (value: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("Point your camera at a QR code");
  const [supported, setSupported] = useState(true);
  const [manualValue, setManualValue] = useState("");

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId = 0;

    async function start() {
      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
        }
      ).BarcodeDetector;

      if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setSupported(false);
          setStatus(
            "Use your phone's camera app to scan any WeLingo QR code, or paste the link below."
          );
        }
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (!cancelled) {
          setSupported(true);
          setStatus("Point your camera at a WeLingo QR code");
        }

        const detector = new DetectorCtor({ formats: ["qr_code"] });
        const scan = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue?.trim();
            if (raw) {
              onDetected(raw);
              return;
            }
          } catch {
            // Video frame still initializing
          }
          timerId = window.setTimeout(() => void scan(), 250);
        };
        void scan();
      } catch {
        if (!cancelled) {
          setSupported(false);
          setStatus(
            "Camera unavailable. Scan with your phone's camera app or paste the invitation link below."
          );
        }
      }
    }

    void start();

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timerId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onClose, onDetected]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan QR code"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[var(--text-primary)]">
            <QrCode className="h-5 w-5 text-[var(--brand)]" strokeWidth={1.85} />
            <h2 className="text-base font-semibold">Scan QR</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-5 w-5" strokeWidth={1.8} />
          </button>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {supported ? (
            <video
              ref={videoRef}
              playsInline
              muted
              className="aspect-square w-full object-cover"
            />
          ) : (
            <div className="flex aspect-[4/3] flex-col items-center justify-center p-6 text-center text-[var(--text-secondary)]">
              <Camera className="h-9 w-9 text-[var(--brand)]" strokeWidth={1.7} />
              <p className="mt-3 text-sm leading-relaxed">{status}</p>
            </div>
          )}
        </div>

        {supported && (
          <p className="mt-3 text-center text-xs text-[var(--text-secondary)]">
            {status}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manualValue.trim()) onDetected(manualValue.trim());
          }}
          className="mt-4 flex gap-2"
        >
          <input
            type="text"
            value={manualValue}
            onChange={(e) => setManualValue(e.target.value)}
            placeholder="Or paste invitation link…"
            aria-label="Invitation link"
            className="min-h-[44px] flex-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <button
            type="submit"
            disabled={!manualValue.trim()}
            aria-label="Join link"
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-40"
          >
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </button>
        </form>
      </div>
    </div>
  );
}
