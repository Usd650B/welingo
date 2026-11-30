"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  Clock,
  Copy,
  Globe2,
  HeartHandshake,
  MessageCircle,
  PhoneOff,
  Share2,
  Smartphone,
  UserMinus,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { AudioWaveform } from "./AudioWaveform";
import { type ConnectionVisualState } from "./ConnectionStatus";
import { ConversationHeader } from "./ConversationHeader";
import {
  ConversationMicrophone,
  type MicrophoneVisualState,
} from "./ConversationMicrophone";
import { EndConversationButton } from "./EndConversationButton";
import { LanguagePickerList } from "./LanguageSelector";
import { UserAvatar } from "./UserAvatar";
import { useAutoVoiceTurn, useRoomAudio } from "../lib/audio-client";
import { useRoomSync } from "../lib/realtime-client";
import { formatMinutes, LOW_BALANCE_WARNING_SECONDS } from "../lib/billing";
import { getLanguage, type LanguageCode } from "../lib/languages";
import type { PublicAppConfig } from "../lib/config";
import {
  roomApi,
  type AudioTokenPayload,
  type Member,
  type Room,
  type Snapshot,
} from "../lib/api-client";

export function CallScreen({
  initial,
  config,
  inviteToken,
  onEnded,
}: {
  initial: Snapshot;
  config: PublicAppConfig;
  inviteToken: string | null;
  onEnded: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [room, setRoom] = useState<Room>(initial.room);
  const [meId] = useState<string>(initial.me);
  const [audioToken, setAudioToken] = useState<AudioTokenPayload | null>(() => {
    if (initial.audio) return initial.audio;
    if (!config.hasLiveKit) {
      return { token: null, url: null, mode: config.mode };
    }
    return null;
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outputId, setOutputId] = useState("");
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [ending, setEnding] = useState(false);

  const me = useMemo<Member | undefined>(
    () => room.members.find((m) => m.id === meId),
    [room.members, meId]
  );
  const joinedMembers = useMemo(
    () => room.members.filter((m) => m.status === "joined"),
    [room.members]
  );
  const otherPeer = useMemo<Member | undefined>(
    () => joinedMembers.find((m) => m.id !== meId),
    [joinedMembers, meId]
  );
  const activeSpeaker = useMemo<Member | undefined>(
    () => joinedMembers.find((m) => m.id === room.active),
    [joinedMembers, room.active]
  );

  const isHost = room.host === meId;
  const isUserSpeaking = room.state === "SPEAKING" && room.active === meId;
  const isTranslating = room.state === "DRAINING_TRANSLATION";
  const isPeerSpeaking =
    (room.state === "SPEAKING" || room.state === "DRAINING_TRANSLATION") &&
    Boolean(room.active) &&
    room.active !== meId;

  const canSelectOutput =
    typeof window !== "undefined" &&
    typeof AudioContext !== "undefined" &&
    "setSinkId" in AudioContext.prototype;

  useEffect(() => {
    if (room.state === "ENDED" || audioToken !== null || !config.hasLiveKit) {
      return;
    }
    let cancelled = false;
    void roomApi("audio", { roomId: room.id })
      .then((snap) => {
        if (cancelled) return;
        setRoom(snap.room);
        if (snap.audio) setAudioToken(snap.audio);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [room.id, room.state, audioToken, config.hasLiveKit]);

  useEffect(() => {
    if (!menuOpen || !canSelectOutput || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    void navigator.mediaDevices.enumerateDevices().then((all) => {
      setOutputs(all.filter((d) => d.kind === "audiooutput" && Boolean(d.deviceId)));
    });
  }, [menuOpen, canSelectOutput]);

  useEffect(() => {
    if (room.state === "ENDED") {
      onEnded();
    }
  }, [room.state, onEnded]);

  const syncRoom = useCallback(async () => {
    try {
      const snap = await roomApi("state", { roomId: room.id });
      setRoom(snap.room);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("no longer") || msg.includes("ended")) {
        onEnded();
      }
    }
  }, [room.id, onEnded]);

  const syncMode = useRoomSync({
    roomId: room.id,
    active: room.state !== "ENDED",
    onSync: syncRoom,
  });

  const handleSpeechStart = useCallback(() => {
    void roomApi("speechStart", { roomId: room.id })
      .then((snap) => setRoom(snap.room))
      .catch(() => {});
  }, [room.id]);

  const handleSpeechEnd = useCallback(() => {
    void roomApi("speechEnd", { roomId: room.id })
      .then((snap) => setRoom(snap.room))
      .catch(() => {});
  }, [room.id]);

  const roomAudio = useRoomAudio({
    roomId: room.id,
    userId: meId,
    speakerId: room.state === "SPEAKING" ? room.active : null,
    listenLanguage: me?.listening ?? "en",
    speakLanguage: activeSpeaker?.speaking ?? me?.speaking ?? "en",
    token: audioToken?.token,
    url: audioToken?.url,
    original: me?.original ?? false,
    muted: Boolean(me?.muted),
    outputId: outputId || undefined,
    voice: me?.voice ?? "natural",
  });

  const autoVoice = useAutoVoiceTurn({
    enabled: room.state !== "ENDED",
    muted: Boolean(me?.muted),
    isCurrentSpeaker: isUserSpeaking,
    someoneElseSpeaking: isPeerSpeaking,
    playingTranslated: roomAudio.playingTranslated,
    onSpeechStart: handleSpeechStart,
    onSpeechEnd: handleSpeechEnd,
  });

  async function toggleMute() {
    if (!me) return;
    try {
      const snap = await roomApi("selfMute", {
        roomId: room.id,
        muted: !me.muted,
      });
      setRoom(snap.room);
    } catch {
      // Transient network hiccup
    }
  }

  async function changeLanguage(lang: LanguageCode) {
    try {
      const snap = await roomApi("preferences", {
        roomId: room.id,
        language: lang,
      });
      setRoom(snap.room);
    } catch {
      // Transient error
    }
  }

  async function removeParticipant(targetId: string) {
    try {
      const snap = await roomApi("remove", {
        roomId: room.id,
        target: targetId,
      });
      setRoom(snap.room);
    } catch {
      // Ignore
    }
  }

  async function toggleSponsor(enabled: boolean, targetId?: string) {
    try {
      const snap = await roomApi("sponsor", {
        roomId: room.id,
        enabled,
        ...(targetId ? { target: targetId } : {}),
      });
      setRoom(snap.room);
    } catch {
      // Insufficient balance or transient error
    }
  }

  async function endCall(endForEveryone = false) {
    setEnding(true);
    try {
      await roomApi(endForEveryone || room.mode === "duo" ? "end" : "leave", {
        roomId: room.id,
      });
    } catch {
      // Close screen regardless
    } finally {
      onEnded();
    }
  }

  const isOffline = syncMode === "offline" || roomAudio.reconnecting;
  const connectionStatus: ConnectionVisualState = isOffline
    ? "reconnecting"
    : roomAudio.connecting || (room.mode === "duo" && !otherPeer)
    ? "connecting"
    : "connected";

  const isSponsoredByOther = Boolean(
    me?.sponsoredBy ||
      (room.sponsorshipEnabled && room.sponsorUserId && room.sponsorUserId !== meId)
  );
  const myBalanceSeconds = me?.walletSeconds ?? 0;
  const sponsorBalanceSeconds = useMemo(() => {
    const sponsorId =
      me?.sponsoredBy ?? (room.sponsorshipEnabled ? room.sponsorUserId : null);
    if (!sponsorId) return 0;
    const sponsorMember = room.members.find((m) => m.id === sponsorId);
    return sponsorMember?.walletSeconds ?? room.creatorRemainingSeconds;
  }, [
    me?.sponsoredBy,
    room.sponsorshipEnabled,
    room.sponsorUserId,
    room.members,
    room.creatorRemainingSeconds,
  ]);

  const isFunded =
    myBalanceSeconds > 0 || (isSponsoredByOther && sponsorBalanceSeconds > 0);
  const needsFunding = !isFunded && config.mode === "live";

  let micState: MicrophoneVisualState = "idle";
  let statusText = "Ready to talk";
  let amplitude = 0;

  if (room.state === "ENDED") {
    micState = "ended";
    statusText = "Conversation ended";
    amplitude = 0;
  } else if (needsFunding) {
    micState = "insufficient";
    statusText = "Insufficient minutes";
    amplitude = 0;
  } else if (isOffline) {
    micState = "reconnecting";
    statusText = "Reconnecting";
    amplitude = 0;
  } else if (roomAudio.connecting) {
    micState = "connecting";
    statusText = "Connecting";
    amplitude = 0;
  } else if (me?.muted) {
    micState = "muted";
    statusText = "Microphone muted";
    amplitude = 0;
  } else if (isUserSpeaking) {
    micState = "speaking";
    statusText = "You're speaking";
    amplitude = autoVoice.micLevel;
  } else if (isTranslating && !roomAudio.playingTranslated) {
    micState = "translating";
    statusText = "Translating";
    amplitude = roomAudio.remoteLevel;
  } else if (
    roomAudio.playingTranslated ||
    (isPeerSpeaking && room.mode === "group")
  ) {
    micState = "peer-speaking";
    statusText = `${activeSpeaker?.name || "Participant"} is speaking`;
    amplitude = roomAudio.remoteLevel;
  } else if (isPeerSpeaking) {
    micState = "listening";
    statusText = "Listening";
    amplitude = roomAudio.remoteLevel;
  } else {
    micState = "idle";
    statusText = "Ready to talk";
    amplitude = autoVoice.micLevel;
  }

  const myLanguage = getLanguage(me?.listening ?? "en");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const inviteUrl = inviteToken ? `${origin}/join/${inviteToken}` : "";
  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const lowMinutesText =
    isFunded &&
    config.mode === "live" &&
    (myBalanceSeconds > 0 ? myBalanceSeconds : sponsorBalanceSeconds) <=
      LOW_BALANCE_WARNING_SECONDS
      ? `${formatMinutes(
          myBalanceSeconds > 0 ? myBalanceSeconds : sponsorBalanceSeconds
        )} remaining`
      : null;

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
      data-testid="active-call-screen"
      className="fixed inset-0 z-40 flex flex-col items-center overflow-y-auto bg-[var(--bg-main)] text-[var(--text-primary)]"
      style={{
        paddingTop: "max(0.75rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
      }}
    >
      {/* Centered spacious mobile-first voice column */}
      <div className="flex min-h-full w-full max-w-[440px] flex-col justify-between gap-4 px-5 py-2 sm:px-6">
        <ConversationHeader
          mode={room.mode}
          peerName={otherPeer ? otherPeer.name : "Waiting to connect"}
          participants={joinedMembers}
          connectionStatus={connectionStatus}
          lowMinutesText={lowMinutesText}
          onBack={() => void endCall(false)}
          onOpenMenu={() => setMenuOpen(true)}
          onOpenParticipants={() => setParticipantsOpen(true)}
        />

        {/* Center Hero: Concentric Avocado Microphone -> Preferred Language -> 25-bar Waveform */}
        <main className="flex flex-col items-center justify-center">
          <ConversationMicrophone
            state={micState}
            level={amplitude}
            statusText={statusText}
            onToggleMute={() => void toggleMute()}
          />

          <p
            dir={myLanguage.rtl ? "rtl" : "ltr"}
            className="mt-1.5 text-xs font-medium text-[var(--text-secondary)]"
          >
            {myLanguage.nativeName}
          </p>

          <div className="mt-5 flex w-full justify-center">
            <AudioWaveform
              level={amplitude}
              active={
                micState === "speaking" ||
                micState === "peer-speaking" ||
                micState === "listening" ||
                micState === "idle"
              }
              muted={micState === "muted" || micState === "reconnecting"}
            />
          </div>

          {autoVoice.micPermissionError && (
            <p
              role="alert"
              className="mt-4 rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2.5 text-center text-xs font-medium text-[var(--warning-text)]"
            >
              Microphone permission required — enable microphone access in your
              browser settings to speak.
            </p>
          )}

          {roomAudio.error && !isOffline && (
            <p
              role="alert"
              className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-center text-xs text-[var(--text-secondary)]"
            >
              Translation temporarily unavailable. Reconnecting automatically...
            </p>
          )}

          {needsFunding && (
            <div
              data-testid="call-funding-banner"
              className="mt-5 flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-center text-xs text-[var(--text-secondary)]"
            >
              <span>Add minutes or ask the other participant to sponsor translation.</span>
              <Link
                href="/minutes"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[var(--brand)] px-3.5 text-xs font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
              >
                <Clock className="h-3.5 w-3.5" strokeWidth={1.9} />
                Buy minutes
              </Link>
            </div>
          )}

          {roomAudio.needsPlaybackGesture && (
            <button
              type="button"
              onClick={() => void roomAudio.enablePlayback()}
              className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[var(--brand)] px-5 text-sm font-medium text-[var(--brand-fg)] shadow-[var(--shadow-sm)] transition hover:bg-[var(--brand-hover)]"
            >
              <Volume2 className="h-4 w-4" strokeWidth={1.9} />
              Tap to enable audio
            </button>
          )}
        </main>

        {/* Bottom Single Red End/Leave Button + Discreet AI Voice Disclosure */}
        <footer className="flex flex-col items-center gap-3 pt-2">
          <EndConversationButton
            label={room.mode === "group" ? "Leave conversation" : "End conversation"}
            disabled={ending}
            onClick={() => void endCall(false)}
          />
          <p className="text-center text-[11px] text-[var(--text-muted)]">
            AI-generated voice translation via OpenAI · Audio is not stored.
          </p>
        </footer>
      </div>

      {/* OVERFLOW MENU SHEET */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Conversation options"
            onClick={() => setMenuOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { y: 32 }}
              animate={{ y: 0 }}
              exit={prefersReducedMotion ? undefined : { y: 32 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl"
              style={{
                paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Options</h2>
                <button
                  type="button"
                  aria-label="Close options"
                  onClick={() => setMenuOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-5 w-5" strokeWidth={1.8} />
                </button>
              </div>

              <div className="mt-5">
                <p className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Globe2 className="h-3.5 w-3.5 text-[var(--brand)]" strokeWidth={1.85} />
                  My listening &amp; speaking language
                </p>
                <LanguagePickerList
                  value={me?.listening ?? "en"}
                  onSelect={(lang) => {
                    void changeLanguage(lang);
                    setMenuOpen(false);
                  }}
                />
              </div>

              {canSelectOutput && outputs.length > 0 && (
                <label className="mt-5 block">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                    <Volume2 className="h-3.5 w-3.5 text-[var(--brand)]" strokeWidth={1.85} />
                    Audio output
                  </span>
                  <select
                    value={outputId}
                    onChange={(e) => setOutputId(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)]"
                  >
                    <option value="">Default device</option>
                    {outputs.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Audio output ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {/* Explicit sponsorship option for funded participants */}
              {myBalanceSeconds > 0 && (
                <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
                  <button
                    type="button"
                    onClick={() =>
                      void toggleSponsor(!(room.sponsorshipEnabled && room.sponsorUserId === meId))
                    }
                    className="flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl bg-[var(--bg-surface)] px-3.5 text-left text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex items-center gap-2.5">
                      <HeartHandshake className="h-4 w-4 text-[var(--brand)]" strokeWidth={1.85} />
                      <span>
                        {room.sponsorshipEnabled && room.sponsorUserId === meId
                          ? "Sponsoring this conversation"
                          : "Sponsor other participants"}
                      </span>
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        room.sponsorshipEnabled && room.sponsorUserId === meId
                          ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                          : "bg-[var(--bg-main)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {room.sponsorshipEnabled && room.sponsorUserId === meId ? "On" : "Off"}
                    </span>
                  </button>
                </div>
              )}

              {room.mode === "group" && (
                <div className="mt-5 space-y-1.5 border-t border-[var(--border-subtle)] pt-4">
                  {inviteUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setShareOpen(true);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                    >
                      <Share2 className="h-4 w-4 text-[var(--brand)]" strokeWidth={1.85} />
                      Share invitation
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setParticipantsOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
                  >
                    <Users className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.85} />
                    View participants ({joinedMembers.length})
                  </button>

                  {isHost && (
                    <button
                      type="button"
                      onClick={() => void endCall(true)}
                      className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-[var(--danger-text)] transition hover:bg-[var(--danger-soft)]"
                    >
                      <PhoneOff className="h-4 w-4" strokeWidth={1.85} />
                      End for everyone
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* GROUP INVITE SHARE SHEET */}
      <AnimatePresence>
        {shareOpen && inviteUrl && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Share group invitation"
            onClick={() => setShareOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { y: 32 }}
              animate={{ y: 0 }}
              exit={prefersReducedMotion ? undefined : { y: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-center text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl"
              style={{
                paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Share invitation</h2>
                <button
                  type="button"
                  aria-label="Close invite"
                  onClick={() => setShareOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-5 w-5" strokeWidth={1.8} />
                </button>
              </div>

              <div className="mt-4 inline-block rounded-2xl border border-[var(--border-subtle)] bg-white p-4">
                <QRCodeSVG
                  value={inviteUrl}
                  size={196}
                  level="M"
                  fgColor="#171717"
                  bgColor="#FFFFFF"
                  includeMargin
                />
              </div>

              <p data-testid="invite-url" className="sr-only">
                {inviteUrl}
              </p>

              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(inviteUrl).catch(() => {});
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-[var(--brand)]" strokeWidth={2} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" strokeWidth={1.8} />
                      Copy link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (canShare) {
                      await navigator
                        .share({
                          title: "Join our WeLingo group",
                          url: inviteUrl,
                        })
                        .catch(() => {});
                    } else {
                      await navigator.clipboard.writeText(inviteUrl).catch(() => {});
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 2000);
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] text-sm font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                >
                  <Share2 className="h-4 w-4" strokeWidth={1.85} />
                  Share link
                </button>
              </div>

              <div className="mt-3 flex items-center justify-center gap-5 text-xs text-[var(--text-secondary)]">
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Join our WeLingo group: ${inviteUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-[var(--text-primary)]"
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.8} />
                  WhatsApp
                </a>
                <span aria-hidden="true" className="text-[var(--border-subtle)]">
                  ·
                </span>
                <a
                  href={`sms:?body=${encodeURIComponent(
                    `Join our WeLingo group: ${inviteUrl}`
                  )}`}
                  className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-[var(--text-primary)]"
                >
                  <Smartphone className="h-3.5 w-3.5" strokeWidth={1.8} />
                  SMS
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* GROUP PARTICIPANTS SHEET */}
      <AnimatePresence>
        {participantsOpen && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-xs sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Participants"
            onClick={() => setParticipantsOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { y: 32 }}
              animate={{ y: 0 }}
              exit={prefersReducedMotion ? undefined : { y: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)] sm:rounded-3xl"
              style={{
                paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">
                  Connected ({joinedMembers.length})
                </h2>
                <button
                  type="button"
                  aria-label="Close participants"
                  onClick={() => setParticipantsOpen(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-5 w-5" strokeWidth={1.8} />
                </button>
              </div>

              <ul className="mt-4 max-h-72 divide-y divide-[var(--border-subtle)] overflow-y-auto">
                {joinedMembers.map((member) => (
                  <li
                    key={member.id}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <UserAvatar
                        name={member.name}
                        avatarUrl={member.avatarUrl}
                        size="sm"
                      />
                      <div>
                        <p className="text-sm font-medium text-[var(--text-primary)]">
                          {member.name} {member.id === meId ? "(You)" : ""}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {getLanguage(member.listening).nativeName}
                        </p>
                      </div>
                    </div>

                    {isHost && member.id !== meId && (
                      <button
                        type="button"
                        onClick={() => void removeParticipant(member.id)}
                        aria-label={`Remove ${member.name}`}
                        className="rounded-full p-2 text-[var(--text-secondary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)]"
                      >
                        <UserMinus className="h-4 w-4" strokeWidth={1.85} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
