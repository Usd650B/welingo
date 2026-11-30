"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Mic } from "lucide-react";
import { BrandLogo, BrandSymbol } from "./BrandLogo";
import { CallScreen } from "./CallScreen";
import { LanguagePickerList } from "./LanguageSelector";
import { isLanguageCode, type LanguageCode } from "../lib/languages";
import type { PublicAppConfig } from "../lib/config";
import {
  fetchProfile,
  roomApi,
  saveProfile,
  type RoomPreview,
  type Snapshot,
  type UserProfile,
} from "../lib/api-client";

export function JoinView({
  token,
  config,
}: {
  token: string;
  config: PublicAppConfig;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<RoomPreview | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [selectedLanguage, setSelectedLanguage] = useState<LanguageCode | null>(
    null
  );
  const [guestName, setGuestName] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const [roomInfo, userProfile] = await Promise.all([
          roomApi<RoomPreview>("preview", { token }),
          fetchProfile().catch(() => null),
        ]);
        if (!alive) return;
        setPreview(roomInfo);
        setProfile(userProfile);

        const savedLocal =
          typeof window !== "undefined" ? localStorage.getItem("wl-lang") : null;
        const resolvedLang =
          userProfile?.preferredLanguage ??
          (isLanguageCode(savedLocal) ? savedLocal : null);
        setSelectedLanguage(resolvedLang);
        if (userProfile?.displayName) {
          setGuestName(userProfile.displayName);
        }
      } catch (err) {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : "This invitation link is invalid or has expired."
          );
        }
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [token]);

  async function joinNow(chosenLang: LanguageCode) {
    setJoining(true);
    setError("");
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem("wl-lang", chosenLang);
      }
      const trimmedName = guestName.trim();
      await saveProfile({
        preferredLanguage: chosenLang,
        ...(trimmedName && !profile?.displayName
          ? { displayName: trimmedName }
          : {}),
      }).catch(() => {});

      if (typeof window !== "undefined" && typeof AudioContext !== "undefined") {
        try {
          const ctx = new AudioContext();
          await ctx.resume();
          if (ctx.state !== "closed") await ctx.close().catch(() => {});
        } catch {
          // AudioContext unlock best-effort
        }
      }

      const snap = await roomApi<Snapshot>("join", {
        token,
        language: chosenLang,
        ...(trimmedName ? { name: trimmedName } : {}),
      });
      sessionStorage.setItem("wl-active-room", snap.room.id);
      setSnapshot(snap);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not join this conversation."
      );
    } finally {
      setJoining(false);
    }
  }

  if (snapshot) {
    return (
      <CallScreen
        initial={snapshot}
        config={config}
        inviteToken={token}
        onEnded={() => {
          sessionStorage.removeItem("wl-active-room");
          router.push("/talk");
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-6 text-center">
        <BrandSymbol className="h-10 w-12 animate-pulse" />
        <p className="mt-4 text-sm text-[var(--text-secondary)]">Connecting…</p>
      </div>
    );
  }

  if (error && !preview) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-6 text-center text-[var(--text-primary)]">
        <div className="w-full max-w-sm rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-8">
          <div className="mx-auto flex justify-center">
            <BrandSymbol className="h-9 w-11" />
          </div>
          <h1 className="mt-5 text-xl font-semibold text-[var(--text-primary)]">
            Unable to join
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">{error}</p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
          >
            Go to WeLingo
          </Link>
        </div>
      </div>
    );
  }

  const hasSavedLanguage = Boolean(
    profile?.preferredLanguage ||
      (typeof window !== "undefined" &&
        isLanguageCode(localStorage.getItem("wl-lang")))
  );
  const hasSavedName = Boolean(profile?.displayName);

  return (
    <div
      className="flex min-h-svh flex-col items-center justify-center bg-[var(--bg-main)] px-5 py-8 text-[var(--text-primary)]"
      style={{
        paddingTop: "max(1.5rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="mx-auto w-full max-w-[400px]">
        <div className="flex justify-center">
          <BrandLogo href="/" size="sm" />
        </div>

        <div className="mt-7 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6 sm:p-7">
          <p className="text-xs font-medium text-[var(--brand-text)]">
            {preview?.mode === "group" ? "Group conversation" : "Voice conversation"}
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            {preview?.hostName && preview.hostName !== "Host"
              ? `Talk with ${preview.hostName}`
              : "Join conversation"}
          </h1>

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs font-medium text-[var(--danger-text)]"
            >
              {error}
            </p>
          )}

          {hasSavedLanguage && selectedLanguage ? (
            <div className="mt-6 space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                Tap below to allow microphone audio and start speaking immediately.
              </p>

              <button
                type="button"
                disabled={joining}
                data-testid="join-start-talking-btn"
                onClick={() => void joinNow(selectedLanguage)}
                className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-6 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-60"
              >
                <Mic className="h-4 w-4" strokeWidth={1.9} />
                {joining ? "Connecting…" : "Start talking"}
              </button>

              <button
                type="button"
                onClick={() => setSelectedLanguage(null)}
                className="block w-full text-center text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                Switch language
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                Select your language to begin talking right away.
              </p>

              <LanguagePickerList
                value={selectedLanguage}
                onSelect={(lang) => setSelectedLanguage(lang)}
              />

              {!hasSavedName && (
                <label className="block pt-1">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Your name (optional)
                  </span>
                  <input
                    type="text"
                    maxLength={48}
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="e.g. Juma"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </label>
              )}

              <button
                type="button"
                disabled={joining || !selectedLanguage}
                data-testid="join-start-talking-btn"
                onClick={() =>
                  selectedLanguage && void joinNow(selectedLanguage)
                }
                className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-6 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] disabled:opacity-45"
              >
                {joining ? "Connecting…" : "Start talking"}
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
