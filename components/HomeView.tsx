"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Clock,
  Globe2,
  Loader2,
  Mic,
  QrCode,
  Users,
} from "lucide-react";
import { AppShell } from "./AppShell";
import { BrandLogo } from "./BrandLogo";
import { CallScreen } from "./CallScreen";
import { LanguagePickerList, LanguageSelector } from "./LanguageSelector";
import { PwaInstallPrompt } from "./PwaInstallPrompt";
import { QRInvitationCard } from "./QRInvitationCard";
import { QrScannerModal } from "./QrScannerModal";
import { formatMinutes } from "../lib/billing";
import {
  getLanguage,
  isLanguageCode,
  type LanguageCode,
} from "../lib/languages";
import { useRoomSync } from "../lib/realtime-client";
import type { PublicAppConfig } from "../lib/config";
import {
  extractInviteToken,
  fetchProfile,
  roomApi,
  RoomApiError,
  saveProfile,
  type Snapshot,
  type UserProfile,
} from "../lib/api-client";

function HomeViewInner({ config }: { config: PublicAppConfig }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefersReducedMotion = useReducedMotion();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [needsInitialLanguage, setNeedsInitialLanguage] = useState(false);

  const [pendingDuo, setPendingDuo] = useState<{
    snapshot: Snapshot;
    invite: string;
  } | null>(null);
  const [activeCall, setActiveCall] = useState<{
    snapshot: Snapshot;
    invite: string | null;
  } | null>(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [languageModalOpen, setLanguageModalOpen] = useState(false);
  const [busy, setBusy] = useState<"duo" | "group" | null>(null);
  const [error, setError] = useState("");
  const [activeRoomHint, setActiveRoomHint] = useState<string | null>(null);
  const handledActionRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    async function init() {
      try {
        const p = await fetchProfile();
        if (!alive) return;

        const localLang =
          typeof window !== "undefined" ? localStorage.getItem("wl-lang") : null;
        if (!p.preferredLanguage && isLanguageCode(localLang)) {
          const updated = await saveProfile({ preferredLanguage: localLang });
          if (alive) setProfile(updated);
        } else {
          setProfile(p);
          if (!p.preferredLanguage) {
            setNeedsInitialLanguage(true);
          }
        }

        const savedRoom = sessionStorage.getItem("wl-active-room");
        if (savedRoom) {
          try {
            const snap = await roomApi<Snapshot>("state", { roomId: savedRoom });
            if (alive && snap.room.state !== "ENDED") {
              const savedInvite = sessionStorage.getItem(
                `wl-invite-${savedRoom}`
              );
              if (
                snap.room.mode === "duo" &&
                snap.room.members.filter((m) => m.status === "joined").length <
                  2 &&
                savedInvite
              ) {
                setPendingDuo({ snapshot: snap, invite: savedInvite });
              } else {
                setActiveCall({ snapshot: snap, invite: savedInvite });
              }
            } else {
              sessionStorage.removeItem("wl-active-room");
            }
          } catch {
            sessionStorage.removeItem("wl-active-room");
          }
        }
      } catch (err) {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not connect to WeLingo."
          );
        }
      } finally {
        if (alive) setLoadingProfile(false);
      }
    }
    void init();
    return () => {
      alive = false;
    };
  }, []);

  const syncPendingDuo = useCallback(async () => {
    if (!pendingDuo) return;
    try {
      const snap = await roomApi<Snapshot>("state", {
        roomId: pendingDuo.snapshot.room.id,
      });
      if (snap.room.state === "ENDED") {
        sessionStorage.removeItem("wl-active-room");
        setPendingDuo(null);
        return;
      }
      const joinedCount = snap.room.members.filter(
        (m) => m.status === "joined"
      ).length;
      if (joinedCount >= 2) {
        setPendingDuo(null);
        setActiveCall({ snapshot: snap, invite: pendingDuo.invite });
      }
    } catch {
      // Transient poll hiccup; continue waiting
    }
  }, [pendingDuo]);

  useRoomSync({
    roomId: pendingDuo?.snapshot.room.id ?? "",
    active: Boolean(pendingDuo),
    onSync: syncPendingDuo,
  });

  async function selectLanguage(lang: LanguageCode) {
    setError("");
    if (typeof window !== "undefined") {
      localStorage.setItem("wl-lang", lang);
    }
    try {
      const updated = await saveProfile({ preferredLanguage: lang });
      setProfile(updated);
      setNeedsInitialLanguage(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save language.");
    }
  }

  async function resumeRoom(roomId: string) {
    setError("");
    setActiveRoomHint(null);
    try {
      const snap = await roomApi<Snapshot>("state", { roomId });
      const savedInvite = sessionStorage.getItem(`wl-invite-${roomId}`);
      sessionStorage.setItem("wl-active-room", snap.room.id);
      setActiveCall({ snapshot: snap, invite: savedInvite });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not resume conversation."
      );
    }
  }

  const preferredLanguage: LanguageCode = profile?.preferredLanguage ?? "en";

  const startOneToOne = useCallback(async () => {
    setError("");
    setActiveRoomHint(null);
    setBusy("duo");
    try {
      const snap = await roomApi<Snapshot>("create", {
        mode: "duo",
        language: preferredLanguage,
      });
      const invite = snap.invite ?? "";
      sessionStorage.setItem("wl-active-room", snap.room.id);
      if (invite) sessionStorage.setItem(`wl-invite-${snap.room.id}`, invite);
      setPendingDuo({ snapshot: snap, invite });
    } catch (err) {
      if (err instanceof RoomApiError && err.activeRoomId) {
        setActiveRoomHint(err.activeRoomId);
      }
      setError(
        err instanceof Error ? err.message : "Could not start conversation."
      );
    } finally {
      setBusy(null);
    }
  }, [preferredLanguage]);

  const startGroupTalk = useCallback(async () => {
    setError("");
    setActiveRoomHint(null);
    setBusy("group");
    try {
      const snap = await roomApi<Snapshot>("create", {
        mode: "group",
        language: preferredLanguage,
      });
      const invite = snap.invite ?? null;
      sessionStorage.setItem("wl-active-room", snap.room.id);
      if (invite) sessionStorage.setItem(`wl-invite-${snap.room.id}`, invite);
      setActiveCall({ snapshot: snap, invite });
    } catch (err) {
      if (err instanceof RoomApiError && err.activeRoomId) {
        setActiveRoomHint(err.activeRoomId);
      }
      setError(
        err instanceof Error ? err.message : "Could not start group talk."
      );
    } finally {
      setBusy(null);
    }
  }, [preferredLanguage]);

  // Handle sidebar deep-link actions (/talk?action=scan or /talk?action=group)
  useEffect(() => {
    const action = searchParams.get("action");
    if (!action || loadingProfile || needsInitialLanguage) return;
    if (handledActionRef.current === action) return;
    handledActionRef.current = action;

    const frame = window.requestAnimationFrame(() => {
      if (action === "scan") {
        setScannerOpen(true);
        router.replace("/talk");
      } else if (action === "group") {
        router.replace("/talk");
        void startGroupTalk();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [searchParams, loadingProfile, needsInitialLanguage, router, startGroupTalk]);

  async function togglePendingSponsorship(enabled: boolean) {
    if (!pendingDuo) return;
    try {
      const snap = await roomApi<Snapshot>("sponsor", {
        roomId: pendingDuo.snapshot.room.id,
        enabled,
      });
      setPendingDuo({ snapshot: snap, invite: pendingDuo.invite });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update sponsorship."
      );
    }
  }

  async function cancelPendingDuo() {
    if (!pendingDuo) return;
    const roomId = pendingDuo.snapshot.room.id;
    sessionStorage.removeItem("wl-active-room");
    sessionStorage.removeItem(`wl-invite-${roomId}`);
    setPendingDuo(null);
    await roomApi("end", { roomId }).catch(() => {});
  }

  function handleCallEnded() {
    if (activeCall) {
      sessionStorage.removeItem("wl-active-room");
      sessionStorage.removeItem(`wl-invite-${activeCall.snapshot.room.id}`);
    }
    setActiveCall(null);
    void fetchProfile()
      .then((p) => setProfile(p))
      .catch(() => {});
  }

  // One-time language onboarding for first-time visitors
  if (!loadingProfile && needsInitialLanguage && !activeCall && !pendingDuo) {
    return (
      <div
        className="flex min-h-svh flex-col justify-center bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)] sm:px-6"
        style={{
          paddingTop: "max(2rem, env(safe-area-inset-top))",
          paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
        }}
      >
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24 }}
          className="mx-auto w-full max-w-[400px]"
        >
          <BrandLogo href="/" size="md" />
          <h1 className="mt-8 text-[26px] leading-tight font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Choose your language
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            We&apos;ll remember your preference so you can start talking in one tap.
          </p>

          <div className="mt-6">
            <LanguagePickerList
              value={profile?.preferredLanguage ?? null}
              onSelect={(lang) => void selectLanguage(lang)}
            />
          </div>
        </motion.div>
      </div>
    );
  }

  const currentLang = getLanguage(profile?.preferredLanguage ?? "en");
  const hasZeroBalance =
    profile !== null && profile.walletSeconds <= 0 && !profile.testerAccess;

  return (
    <>
      <AppShell
        profile={profile}
        maxWidth="max-w-2xl"
        centerContent
        onNewConversation={() => {
          if (!busy) void startOneToOne();
        }}
        onScanQr={() => setScannerOpen(true)}
        onGroupTalk={() => {
          if (!busy) void startGroupTalk();
        }}
      >
        <motion.main
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="mx-auto flex w-full max-w-lg flex-col items-center text-center"
        >
          {/* Main Heading */}
          <h1 className="text-[28px] leading-[1.2] font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[34px]">
            Who are we talking to today?
          </h1>
          <p className="mt-2 text-[15px] text-[var(--text-secondary)] sm:text-base">
            Your language is enough.
          </p>

          {/* Error Feedback */}
          {error && (
            <div
              role="alert"
              className="mt-6 flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-left text-sm text-[var(--danger-text)]"
            >
              <span>{error}</span>
              {activeRoomHint && (
                <button
                  type="button"
                  onClick={() => void resumeRoom(activeRoomHint)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-full bg-[var(--brand)] px-3.5 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                >
                  Return to call
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Centerpiece circular Electric Lime microphone button */}
          <div className="mt-10 flex flex-col items-center sm:mt-12">
            <div className="relative flex h-[156px] w-[156px] items-center justify-center sm:h-[172px] sm:w-[172px]">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-[var(--brand-soft)]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-3.5 rounded-full border border-[var(--brand-border)]"
              />
              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { scale: 1.03 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                disabled={busy !== null}
                data-testid="start-conversation-card"
                aria-label="Start conversation"
                onClick={() => void startOneToOne()}
                className="relative z-10 flex h-[108px] w-[108px] items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-fg)] shadow-[var(--shadow-md)] transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-70 sm:h-[116px] sm:w-[116px]"
              >
                {busy === "duo" ? (
                  <Loader2
                    className="h-9 w-9 animate-spin"
                    strokeWidth={1.9}
                  />
                ) : (
                  <Mic className="h-10 w-10" strokeWidth={1.85} />
                )}
              </motion.button>
            </div>

            <span className="mt-4 text-sm font-medium text-[var(--text-primary)]">
              {busy === "duo" ? "Starting..." : "Start conversation"}
            </span>
          </div>

          {/* Two Compact Pill Secondary Actions */}
          <div className="mt-8 flex w-full max-w-xs flex-row items-center justify-center gap-3 sm:max-w-none">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
              disabled={busy !== null}
              data-testid="scan-qr-card"
              onClick={() => setScannerOpen(true)}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60 sm:flex-none"
            >
              <QrCode
                className="h-4 w-4 text-[var(--brand)]"
                strokeWidth={1.85}
              />
              <span>Scan QR</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
              disabled={busy !== null}
              data-testid="group-talk-card"
              onClick={() => void startGroupTalk()}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-60 sm:flex-none"
            >
              <Users
                className="h-4 w-4 text-[var(--brand)]"
                strokeWidth={1.85}
              />
              <span>{busy === "group" ? "Opening..." : "Group talk"}</span>
            </motion.button>
          </div>

          {/* Discreet Language & Available Minutes Strip */}
          <div className="mt-10 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            {loadingProfile ? (
              <div className="flex items-center gap-2">
                <span className="h-7 w-24 animate-pulse rounded-full bg-[var(--bg-surface)]" />
                <span className="h-7 w-20 animate-pulse rounded-full bg-[var(--bg-surface)]" />
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="language-selector-row"
                  onClick={() => setLanguageModalOpen(true)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Globe2
                    className="h-3.5 w-3.5 text-[var(--brand)]"
                    strokeWidth={1.85}
                  />
                  <span dir={currentLang.rtl ? "rtl" : "ltr"}>
                    {currentLang.nativeName}
                  </span>
                </button>

                {profile && (
                  <Link
                    href="/minutes"
                    data-testid="home-minutes-indicator"
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Clock
                      className="h-3.5 w-3.5 text-[var(--brand)]"
                      strokeWidth={1.85}
                    />
                    <span>{formatMinutes(profile.walletSeconds)}</span>
                  </Link>
                )}
              </>
            )}
          </div>

          {/* Calm zero-balance note (discreet, non-intrusive) */}
          {hasZeroBalance && (
            <p
              data-testid="zero-balance-banner"
              className="mt-3 text-xs text-[var(--text-muted)]"
            >
              0 translation minutes available.{" "}
              <Link
                href="/minutes"
                className="font-medium text-[var(--brand-text)] underline underline-offset-4 hover:opacity-80"
              >
                Add minutes
              </Link>
            </p>
          )}
          {profile?.testerAccess && config.deploymentMode === "testing" && (
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Authorized MVP tester · conversations end after{" "}
              {config.paymentsEnabled ? "your funded limit" : "the server-set test limit"}.
            </p>
          )}

          <div className="mt-8 w-full max-w-md text-left">
            <PwaInstallPrompt />
          </div>
        </motion.main>
      </AppShell>

      <LanguageSelector
        value={profile?.preferredLanguage ?? "en"}
        open={languageModalOpen}
        onOpenChange={setLanguageModalOpen}
        hideTrigger
        onChange={(lang) => void selectLanguage(lang)}
      />

      {/* Smooth QR -> Active Call Transitions */}
      <AnimatePresence mode="wait">
        {pendingDuo && !activeCall && (
          <QRInvitationCard
            key="qr-invite"
            inviteToken={pendingDuo.invite}
            hostName={profile?.displayName}
            canSponsor={(profile?.walletSeconds ?? 0) > 0}
            sponsorshipEnabled={pendingDuo.snapshot.room.sponsorshipEnabled}
            onToggleSponsor={(enabled) =>
              void togglePendingSponsorship(enabled)
            }
            onBack={() => void cancelPendingDuo()}
          />
        )}

        {activeCall && (
          <CallScreen
            key="active-call"
            initial={activeCall.snapshot}
            config={config}
            inviteToken={activeCall.invite}
            onEnded={handleCallEnded}
          />
        )}
      </AnimatePresence>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(raw) => {
          setScannerOpen(false);
          const token = extractInviteToken(raw);
          if (token) {
            router.push(`/join/${encodeURIComponent(token)}`);
          }
        }}
      />
    </>
  );
}

export function HomeView({ config }: { config: PublicAppConfig }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-[var(--bg-main)]">
          <div className="h-10 w-10 animate-pulse rounded-full bg-[var(--brand-soft)]" />
        </div>
      }
    >
      <HomeViewInner config={config} />
    </Suspense>
  );
}
