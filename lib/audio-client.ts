"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ConnectionState,
  RemoteAudioTrack,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";

export type RoomAudioOptions = {
  roomId: string;
  userId: string;
  speakerId: string | null;
  listenLanguage: string;
  speakLanguage: string;
  token?: string | null;
  url?: string | null;
  volume?: number;
  original?: boolean;
  muted?: boolean;
  deviceId?: string;
  outputId?: string;
  voice?: string;
  speed?: number;
};

/**
 * Automatic Voice Activity Detection (VAD) for natural hands-free conversations.
 * - Measures real microphone RMS audio levels (no fake animations when silent)
 * - Detects speech onset (~160ms above noise floor) -> notifies server automatically
 * - Detects natural sentence completion (~1.4s silence hangover) -> releases turn automatically
 * - Applies hardware echo cancellation, noise suppression, and auto gain control
 */
export function useAutoVoiceTurn({
  enabled,
  muted,
  isCurrentSpeaker,
  someoneElseSpeaking,
  playingTranslated = false,
  deviceId,
  onSpeechStart,
  onSpeechEnd,
}: {
  enabled: boolean;
  muted: boolean;
  isCurrentSpeaker: boolean;
  someoneElseSpeaking: boolean;
  playingTranslated?: boolean;
  deviceId?: string;
  onSpeechStart: () => void;
  onSpeechEnd: () => void;
}) {
  const [micLevel, setMicLevel] = useState(0);
  const [micReady, setMicReady] = useState(false);
  const [micPermissionError, setMicPermissionError] = useState("");

  const stateRef = useRef({
    muted,
    isCurrentSpeaker,
    someoneElseSpeaking,
    playingTranslated,
    onSpeechStart,
    onSpeechEnd,
  });
  useEffect(() => {
    stateRef.current = {
      muted,
      isCurrentSpeaker,
      someoneElseSpeaking,
      playingTranslated,
      onSpeechStart,
      onSpeechEnd,
    };
  }, [
    muted,
    isCurrentSpeaker,
    someoneElseSpeaking,
    playingTranslated,
    onSpeechStart,
    onSpeechEnd,
  ]);

  useEffect(() => {
    if (!enabled) return;
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let timer: number | null = null;
    let speechFrames = 0;
    let lastLoudAt = 0;
    let sentStartAt = 0;

    void navigator.mediaDevices
      .getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(s).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        setMicReady(true);
        setMicPermissionError("");

        timer = window.setInterval(() => {
          const st = stateRef.current;
          // Pause VAD capture while muted or while synthesized translated audio is playing
          // to prevent acoustic feedback loops from re-capturing translated speech
          if (st.muted || (st.playingTranslated && !st.isCurrentSpeaker)) {
            setMicLevel(0);
            speechFrames = 0;
            return;
          }
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const norm = (samples[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const scaled = Math.min(1, rms * 5.4);
          setMicLevel(scaled > 0.03 ? scaled : 0);

          const now = Date.now();
          // Higher threshold while peer audio is playing to guard against speakerphone bleed
          const onsetThreshold = st.someoneElseSpeaking ? 0.24 : 0.13;

          if (scaled >= onsetThreshold) {
            speechFrames++;
            lastLoudAt = now;
            if (speechFrames >= 2 && !st.isCurrentSpeaker && now - sentStartAt > 1200) {
              sentStartAt = now;
              st.onSpeechStart();
            } else if (st.isCurrentSpeaker && now - sentStartAt > 5000) {
              // Refresh active speaking heartbeat
              sentStartAt = now;
              st.onSpeechStart();
            }
          } else {
            speechFrames = 0;
            if (st.isCurrentSpeaker && lastLoudAt > 0 && now - lastLoudAt > 1450) {
              lastLoudAt = 0;
              st.onSpeechEnd();
            }
          }
        }, 80);
      })
      .catch(() => {
        if (!cancelled) {
          setMicReady(false);
          setMicPermissionError("Allow microphone access to start talking.");
        }
      });

    return () => {
      cancelled = true;
      if (timer !== null) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
      setMicReady(false);
      setMicLevel(0);
    };
  }, [enabled, deviceId]);

  return {
    micLevel: enabled && !muted ? micLevel : 0,
    micReady: enabled ? micReady : false,
    micPermissionError: enabled ? micPermissionError : "",
  };
}

/**
 * Connects to LiveKit WebRTC for real-time multilingual audio delivery.
 * Subscribes strictly to the shared translated track for the listener's language
 * (or direct speaker audio when both participants speak the same language).
 */
export function useRoomAudio(opts: RoomAudioOptions) {
  const current = useRef(opts);
  const live = useRef<Room | null>(null);
  const [connectionState, setConnectionState] = useState<string>("idle");
  const [error, setError] = useState("");
  const [remoteLevel, setRemoteLevel] = useState(0);
  const [playingTranslated, setPlayingTranslated] = useState(false);
  const [needsPlaybackGesture, setNeedsPlaybackGesture] = useState(false);
  const { url, token } = opts;
  const reconcile = useRef<() => void>(() => {});

  useEffect(() => {
    current.current = opts;
    reconcile.current();
  }, [opts]);

  useEffect(() => {
    if (!url || !token) return;
    let cancelled = false;
    const room = new Room();
    const elements = new Set<HTMLMediaElement>();
    live.current = room;
    let micPending = false;
    let micFailed = false;

    const report = (e: unknown) => {
      if (!cancelled) {
        setError(e instanceof Error ? e.message : "Audio connection interrupted.");
      }
    };

    const sync = () => {
      if (room.state !== ConnectionState.Connected || cancelled) return;
      const o = current.current;
      const shouldPublish =
        o.userId === o.speakerId &&
        !o.muted &&
        Boolean(room.localParticipant.permissions?.canPublish);
      if (!shouldPublish) micFailed = false;
      if (
        !micPending &&
        !micFailed &&
        shouldPublish !== room.localParticipant.isMicrophoneEnabled
      ) {
        micPending = true;
        void room.localParticipant
          .setMicrophoneEnabled(shouldPublish, {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            deviceId: o.deviceId || undefined,
          })
          .catch((e) => {
            micFailed = true;
            report(e);
          })
          .finally(() => {
            micPending = false;
          });
      }

      const direct = Boolean(o.original) || o.speakLanguage === o.listenLanguage;
      const lang = o.listenLanguage.split("-")[0];
      const speed = Number(o.speed ?? 1);
      const speedLabel = Number.isInteger(speed) ? String(speed) : String(speed);
      const desiredTrack = `translation:${lang}:${o.voice || "natural"}:${speedLabel}`;

      room.remoteParticipants.forEach((p) =>
        p.audioTrackPublications.forEach((pub) => {
          const wants =
            p.identity === "welingo-translator"
              ? !direct && pub.trackName === desiredTrack
              : direct && p.identity === o.speakerId;
          if (pub.isDesired !== wants) pub.setSubscribed(Boolean(wants));
          if (pub.track instanceof RemoteAudioTrack) {
            pub.track.setVolume(Math.max(0, Math.min(o.volume ?? 1, 1)));
          }
        })
      );
    };

    reconcile.current = sync;
    room
      .on(RoomEvent.TrackPublished, sync)
      .on(RoomEvent.ParticipantPermissionsChanged, sync)
      .on(RoomEvent.ConnectionStateChanged, (s) => {
        if (!cancelled) setConnectionState(s);
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (!cancelled) setNeedsPlaybackGesture(!room.canPlaybackAudio);
      })
      .on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio || cancelled) return;
        const el = track.attach();
        elements.add(el);
        document.body.appendChild(el);
        el.hidden = true;
        void el.play().catch(() => {
          if (!cancelled) setNeedsPlaybackGesture(true);
        });
        sync();
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => {
          elements.delete(el);
          el.remove();
        });
      });

    void room
      .connect(url, token, { autoSubscribe: false })
      .then(() => {
        if (cancelled) return room.disconnect();
        setNeedsPlaybackGesture(!room.canPlaybackAudio);
        sync();
      })
      .catch(report);

    const interval = window.setInterval(() => {
      sync();
      const active = current.current.speakerId;
      const translatorLevel =
        room.remoteParticipants.get("welingo-translator")?.audioLevel ?? 0;
      const speakerLevel =
        active && active !== room.localParticipant.identity
          ? room.remoteParticipants.get(active)?.audioLevel ?? 0
          : 0;
      const peak = Math.max(translatorLevel, speakerLevel);
      setRemoteLevel(peak > 0.02 ? peak : 0);
      setPlayingTranslated(
        room.canPlaybackAudio &&
          peak > 0.04 &&
          [...elements].some((el) => !el.paused && !el.ended)
      );
    }, 160);

    return () => {
      cancelled = true;
      clearInterval(interval);
      reconcile.current = () => {};
      live.current = null;
      elements.forEach((el) => el.remove());
      void room.disconnect();
    };
  }, [token, url]);

  useEffect(() => {
    if (opts.outputId && live.current) {
      void live.current
        .switchActiveDevice("audiooutput", opts.outputId)
        .catch(() => {});
    }
  }, [opts.outputId, connectionState]);

  const enablePlayback = useCallback(async () => {
    try {
      if (live.current) {
        await live.current.startAudio();
      }
      setNeedsPlaybackGesture(false);
      setError("");
      return true;
    } catch {
      return false;
    }
  }, []);

  return {
    connected: Boolean(token && connectionState === ConnectionState.Connected),
    reconnecting: Boolean(
      token &&
        (connectionState === ConnectionState.Reconnecting ||
          connectionState === ConnectionState.Disconnected)
    ),
    connecting: Boolean(token && connectionState === ConnectionState.Connecting),
    error,
    remoteLevel,
    playingTranslated,
    needsPlaybackGesture,
    enablePlayback,
  };
}
