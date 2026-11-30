/**
 * WeLingo Persistent Node.js Real-Time Audio Translation Worker.
 *
 * Runs as a long-lived container on Railway / Fly.io / Cloud Run (NOT Vercel).
 * Architecture:
 *   Microphone -> WebRTC/LiveKit -> Node Media Worker -> OpenAI Realtime API
 *              -> Translated 24 kHz PCM Audio -> LiveKit -> Recipient Earphones
 *
 * Guarantees:
 *   - Uses OpenAI exclusively (`gpt-realtime-translate` primary, optional
 *     `gpt-realtime-2.1-mini` / `gpt-realtime-2.1` interpreter fallbacks).
 *   - Server-authoritative speaking floor & atomic pre-flight wallet reservation.
 *   - Reuses ONE OpenAI session & ONE LiveKit audio track per unique
 *     `(targetLanguage, voiceStyle, speed)` stream across all listeners.
 *   - Never subscribes to or re-translates `welingo-translator` tracks (no echo loop).
 *   - Never persists or displays conversation transcripts or audio recordings.
 */

import http from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  getOpenAIBudgetStatus,
  consumeOpenAIBudget,
  releaseOpenAIBudget,
  reserveOpenAIBudget,
  settleOpenAIBudget,
} from "./budget.js";
import { AccessToken } from "livekit-server-sdk";
import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
  dispose as disposeLiveKit,
  type RemoteAudioTrack,
  type RemoteParticipant,
} from "@livekit/rtc-node";
import {
  GLOBAL_LANGUAGES,
  normalizeLanguageCode,
  type VoiceStyle,
} from "../../lib/languages.js";
import {
  defaultTranslationProvider,
  getOpenAIModelsFromEnv,
  type OpenAIModelsConfig,
} from "../../lib/translation-provider.js";
import {
  downmixToMono,
  int16ToPcmBuffer,
  OPENAI_SAMPLE_RATE,
  pcm16Rms,
  resamplePcm16Mono,
} from "./audio.js";
import {
  createOpenAITranslationSession,
  type LiveTranslationStreamSession,
  type OpenAISessionMetrics,
} from "./openai-sessions.js";
import { runQaEvaluation } from "./qa-harness.js";

const PORT = Number(process.env.PORT || 8080);
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
  /\/$/,
  ""
);
const WORKER_SECRET = process.env.WORKER_AUTH_SECRET || "";
const LIVEKIT_URL = process.env.LIVEKIT_URL || "";
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || "";
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || "";
type RoomMember = {
  id: string;
  name: string;
  speaking: string;
  listening: string;
  voice?: VoiceStyle;
  speed?: number;
  original?: boolean;
  muted?: boolean;
  status: string;
  walletSeconds?: number;
  sponsoredBy?: string | null;
};

type ServerRoomState = {
  id: string;
  revision: number;
  state: string;
  active: string | null;
  turnId: string | null;
  expires: number;
  host: string;
  sponsorUserId?: string | null;
  sponsorshipEnabled?: boolean;
  creatorRemainingSeconds?: number;
  members: RoomMember[];
};

type EngineControlConfig = {
  emergencyShutdown: boolean;
  maxConcurrentSessions: number;
  modelsConfig: OpenAIModelsConfig;
};

type ListenerGroup = {
  key: string;
  targetCode: string;
  voice: VoiceStyle;
  speed: number;
  listenerIds: string[];
};

export function groupActiveListeners(
  members: readonly RoomMember[],
  speakerId: string,
  sourceCode: string
): ListenerGroup[] {
  const map = new Map<string, ListenerGroup>();
  for (const m of members) {
    if (m.id === speakerId) continue;
    const st = m.status.toLowerCase();
    if (
      st === "left" ||
      st === "removed" ||
      st === "disconnected" ||
      st === "rejected" ||
      st === "pending"
    ) {
      continue;
    }
    if (m.original === true) continue;
    const targetCode = normalizeLanguageCode(m.listening) ?? "en";
    if (targetCode === sourceCode) continue; // Same language uses direct WebRTC audio
    const voice: VoiceStyle =
      m.voice === "warm" || m.voice === "clear" ? m.voice : "natural";
    const rawSpeed = Number(m.speed ?? 1);
    const speed =
      rawSpeed >= 0.8 && rawSpeed <= 1.2 ? Math.round(rawSpeed * 10) / 10 : 1;
    const speedLabel = Number.isInteger(speed) ? String(speed) : String(speed);
    const key = `${targetCode}:${voice}:${speedLabel}`;
    const existing = map.get(key);
    if (existing) {
      existing.listenerIds.push(m.id);
    } else {
      map.set(key, { key, targetCode, voice, speed, listenerIds: [m.id] });
    }
  }
  return [...map.values()];
}

async function postAppRooms<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${APP_URL}/api/rooms`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WORKER_SECRET}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`App authority rejected ${String(payload.action)} (${res.status})`);
  }
  return (await res.json()) as T;
}

class RoomMediaSession {
  readonly roomId: string;
  private readonly lkRoom = new Room();
  private state: ServerRoomState;
  private engineConfig: EngineControlConfig;
  private verifiedAt = Date.now();
  private closed = false;

  private activeTurnId: string | null = null;
  private activeSpeakerId: string | null = null;
  private activeSourceCode = "en";
  private activeSpeechMs = 0;
  private silenceHangoverFrames = 0;
  private fundedListeners = new Set<string>();
  private finishingTurn: Promise<void> | null = null;
  private drainedTurnId: string | null = null;

  // Shared LiveKit translated output tracks reused across turns per (lang:voice:speed)
  private readonly outputTracks = new Map<
    string,
    { source: AudioSource; track: LocalAudioTrack }
  >();
  // Active OpenAI streaming sessions for the current speaking turn (1 per unique group)
  private readonly activeStreams = new Map<string, LiveTranslationStreamSession>();
  private readonly budgetReservations = new Map<string, string>();
  private attemptedTurnId: string | null = null;
  private budgetStoppedTurnId: string | null = null;

  constructor(initial: ServerRoomState, config: EngineControlConfig) {
    this.roomId = initial.id;
    this.state = initial;
    this.engineConfig = config;
  }

  get openAISessionCount(): number {
    return this.activeStreams.size;
  }

  get lastVerifiedAt(): number {
    return this.verifiedAt;
  }

  get isDrainedForCurrentTurn(): boolean {
    return (
      this.state.state === "DRAINING_TRANSLATION" &&
      (this.drainedTurnId === this.state.turnId || this.activeTurnId === null)
    );
  }

  async connect(): Promise<void> {
    const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
      identity: "welingo-translator",
    });
    token.addGrant({ roomJoin: true, room: this.roomId });
    const jwt = await token.toJwt();

    this.lkRoom.on(
      RoomEvent.TrackSubscribed,
      (track, _pub, participant: RemoteParticipant) => {
        if (
          track.kind !== TrackKind.KIND_AUDIO ||
          participant.identity === "welingo-translator"
        ) {
          return;
        }
        void this.consumeSpeakerTrack(
          track as RemoteAudioTrack,
          participant.identity
        );
      }
    );

    await this.lkRoom.connect(LIVEKIT_URL, jwt, {
      autoSubscribe: true,
      dynacast: false,
    });
  }

  private async ensureOutputTrack(groupKey: string): Promise<AudioSource> {
    const existing = this.outputTracks.get(groupKey);
    if (existing) return existing.source;

    const source = new AudioSource(OPENAI_SAMPLE_RATE, 1, 300);
    const track = LocalAudioTrack.createAudioTrack(
      `translation:${groupKey}`,
      source
    );
    await this.lkRoom.localParticipant!.publishTrack(
      track,
      new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE })
    );
    this.outputTracks.set(groupKey, { source, track });
    return source;
  }

  private isSpeakerAuthorized(identity: string): boolean {
    if (this.closed || this.engineConfig.emergencyShutdown) return false;
    if (this.state.state !== "SPEAKING") return false;
    if (
      this.activeTurnId !== this.state.turnId ||
      this.state.active !== identity
    ) {
      return false;
    }
    if (Date.now() - this.verifiedAt >= 3000) return false;
    const member = this.state.members.find((m) => m.id === identity);
    if (!member || member.muted) return false;
    return this.activeStreams.size > 0;
  }

  private async consumeSpeakerTrack(
    track: RemoteAudioTrack,
    identity: string
  ): Promise<void> {
    const stream = new AudioStream(track, OPENAI_SAMPLE_RATE, 1);
    try {
      for await (const frame of stream) {
        if (this.closed) break;
        if (!this.isSpeakerAuthorized(identity)) continue;

        const mono = downmixToMono(frame.data, frame.channels);
        const pcm24k = resamplePcm16Mono(
          mono,
          frame.sampleRate,
          OPENAI_SAMPLE_RATE
        );
        const rms = pcm16Rms(pcm24k);
        const frameMs = (pcm24k.length / OPENAI_SAMPLE_RATE) * 1000;
        const isSpeech = rms >= 0.008;

        if (isSpeech) {
          this.silenceHangoverFrames = 45;
          this.activeSpeechMs += frameMs;
        } else if (this.silenceHangoverFrames > 0) {
          this.silenceHangoverFrames -= 1;
        }

        const pcmBuf = int16ToPcmBuffer(pcm24k);
        // Feed continuous audio to active streams (dedicated model needs continuous frames during pauses)
        for (const [groupKey, sess] of this.activeStreams) {
          if (isSpeech || this.silenceHangoverFrames > 0) {
            const reservationKey = this.budgetReservations.get(groupKey);
            if (
              reservationKey &&
              !(await consumeOpenAIBudget(reservationKey, frameMs / 1000))
            ) {
              const turnId = this.activeTurnId;
              if (turnId && this.budgetStoppedTurnId !== turnId) {
                this.budgetStoppedTurnId = turnId;
                void this.reportError(
                  "DAILY_OPENAI_BUDGET_REACHED",
                  "The configured daily OpenAI budget has been reached."
                );
                this.finishingTurn = this.finishActiveTurn();
              }
              break;
            }
            sess.sendPcm24k(pcmBuf, isSpeech);
          }
        }
      }
    } catch (err) {
      console.error(
        `[worker] audio stream error room=${this.roomId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  async applyState(
    nextState: ServerRoomState,
    config: EngineControlConfig
  ): Promise<void> {
    if (nextState.revision < this.state.revision) return;
    this.state = nextState;
    this.engineConfig = config;
    this.verifiedAt = Date.now();

    if (
      this.activeTurnId &&
      (nextState.turnId !== this.activeTurnId ||
        nextState.state !== "SPEAKING" ||
        config.emergencyShutdown) &&
      !this.finishingTurn
    ) {
      this.finishingTurn = this.finishActiveTurn();
    }

    if (
      !config.emergencyShutdown &&
      nextState.state === "SPEAKING" &&
      nextState.turnId &&
      this.activeTurnId === null &&
      !this.finishingTurn
    ) {
      await this.startTurn(nextState);
    }
  }

  private async startTurn(state: ServerRoomState): Promise<void> {
    if (!state.turnId || this.attemptedTurnId === state.turnId) return;
    this.attemptedTurnId = state.turnId;
    const speaker = state.members.find((m) => m.id === state.active);
    if (!speaker) return;

    const sourceCode = normalizeLanguageCode(speaker.speaking) ?? "en";
    const listenerGroups = groupActiveListeners(
      state.members,
      speaker.id,
      sourceCode
    );
    const allTranslatedListeners = listenerGroups.flatMap((g) => g.listenerIds);
    if (allTranslatedListeners.length === 0) {
      // Same-language participants hear original WebRTC audio directly; zero OpenAI calls
      return;
    }

    // Check global concurrency cap before opening new OpenAI sessions
    const totalActive = countGlobalOpenAISessions();
    if (
      totalActive + listenerGroups.length >
      this.engineConfig.maxConcurrentSessions
    ) {
      void this.reportError(
        "CONCURRENCY_LIMIT_REACHED",
        "Maximum concurrent OpenAI translation sessions reached."
      );
      return;
    }

    const reservationKeys: string[] = [];
    try {
      for (const group of listenerGroups) {
        const key = `${this.roomId}:${state.turnId}:${group.key}`;
        if (!(await reserveOpenAIBudget(key))) {
          await Promise.all(
            reservationKeys.map((reservedKey) =>
              releaseOpenAIBudget(reservedKey)
            )
          );
          for (const group of listenerGroups) {
            this.budgetReservations.delete(group.key);
          }
          this.budgetStoppedTurnId = state.turnId;
          void this.reportError(
            "DAILY_OPENAI_BUDGET_REACHED",
            "The configured daily OpenAI budget has been reached."
          );
          return;
        }
        reservationKeys.push(key);
        this.budgetReservations.set(group.key, key);
      }
    } catch (err) {
      await Promise.all(
        reservationKeys.map((key) => releaseOpenAIBudget(key))
      );
      for (const group of listenerGroups) {
        this.budgetReservations.delete(group.key);
      }
      void this.reportError(
        "OPENAI_BUDGET_STATE_ERROR",
        err instanceof Error
          ? err.message
          : "Could not reserve the daily OpenAI budget."
      );
      return;
    }

    // Pre-flight atomic wallet reservation
    let funded = new Set<string>();
    try {
      const reservation = await postAppRooms<{
        allowed: boolean;
        fundedListeners?: string[];
      }>({
        action: "workerReserve",
        roomId: this.roomId,
        turnId: state.turnId,
        speakerId: speaker.id,
        listenerIds: allTranslatedListeners,
        reserveSeconds: 30,
      });
      if (!reservation.allowed || !reservation.fundedListeners?.length) {
        await Promise.all(
          reservationKeys.map((key) => releaseOpenAIBudget(key))
        );
        for (const group of listenerGroups) {
          this.budgetReservations.delete(group.key);
        }
        return;
      }
      funded = new Set(reservation.fundedListeners);
    } catch (err) {
      await Promise.all(
        reservationKeys.map((key) => releaseOpenAIBudget(key))
      );
      for (const group of listenerGroups) {
        this.budgetReservations.delete(group.key);
      }
      void this.reportError(
        "WALLET_RESERVATION_ERROR",
        err instanceof Error ? err.message : "Could not reserve minutes."
      );
      return;
    }

    this.activeTurnId = state.turnId;
    this.activeSpeakerId = speaker.id;
    this.activeSourceCode = sourceCode;
    this.activeSpeechMs = 0;
    this.silenceHangoverFrames = 0;
    this.fundedListeners = funded;

    // Open ONE OpenAI session per unique funded (targetLang, voice, speed) stream
    await Promise.all(
      listenerGroups.map(async (group) => {
        const fundedInGroup = group.listenerIds.filter((uid) => funded.has(uid));
        if (fundedInGroup.length === 0) {
          const reservationKey = this.budgetReservations.get(group.key);
          if (reservationKey) {
            await releaseOpenAIBudget(reservationKey);
            this.budgetReservations.delete(group.key);
          }
          return;
        }

        const route = defaultTranslationProvider.resolveRoute({
          sourceLanguage: sourceCode,
          targetLanguage: group.targetCode,
          voiceStyle: group.voice,
          speakerId: speaker.id,
          config: this.engineConfig.modelsConfig,
        });

        if (route.kind === "unavailable" || route.kind === "direct_original") {
          const reservationKey = this.budgetReservations.get(group.key);
          if (reservationKey) {
            await releaseOpenAIBudget(reservationKey);
            this.budgetReservations.delete(group.key);
          }
          if (route.kind === "unavailable") {
            void this.reportError("DIRECTION_UNAVAILABLE", route.reason);
          }
          return;
        }

        const outSource = await this.ensureOutputTrack(group.key);
        const session = createOpenAITranslationSession(route, {
          onAudioOutput: (samples) => {
            if (this.closed) return;
            const frame = new AudioFrame(
              samples,
              OPENAI_SAMPLE_RATE,
              1,
              samples.length
            );
            void outSource.captureFrame(frame).catch(() => {});
          },
          onError: (code, msg) => {
            void this.reportError(code, msg);
          },
        });
        if (!session) {
          const reservationKey = this.budgetReservations.get(group.key);
          if (reservationKey) {
            await releaseOpenAIBudget(reservationKey);
            this.budgetReservations.delete(group.key);
          }
          return;
        }

        try {
          await session.connect();
          this.activeStreams.set(group.key, session);
        } catch (err) {
          const reservationKey = this.budgetReservations.get(group.key);
          if (reservationKey) {
            await releaseOpenAIBudget(reservationKey);
            this.budgetReservations.delete(group.key);
          }
          void this.reportError(
            "OPENAI_CONNECT_FAILED",
            err instanceof Error
              ? err.message
              : "Could not open OpenAI translation session."
          );
        }
      })
    );
  }

  private async finishActiveTurn(): Promise<void> {
    const turnId = this.activeTurnId;
    const speakerId = this.activeSpeakerId;
    const sourceCode = this.activeSourceCode;
    const speechMs = this.activeSpeechMs;
    const streamsEntries = [...this.activeStreams.entries()];
    this.activeStreams.clear();

    const metricsByGroup = new Map<string, OpenAISessionMetrics>();
    await Promise.all(
      streamsEntries.map(async ([groupKey, sess]) => {
        try {
          const m = await sess.finishTurn();
          metricsByGroup.set(groupKey, m);
          const reservationKey = this.budgetReservations.get(groupKey);
          if (reservationKey) {
            try {
              await settleOpenAIBudget(
                reservationKey,
                m.estimatedProviderCostUsd,
                m.providerAudioSeconds
              );
              this.budgetReservations.delete(groupKey);
            } catch (error) {
              void this.reportError(
                "OPENAI_BUDGET_SETTLEMENT_ERROR",
                error instanceof Error
                  ? error.message
                  : "Could not settle daily OpenAI usage."
              );
            }
          }
        } finally {
          await sess.close();
        }
      })
    );

    // Wait for LiveKit output playout buffers to drain
    await Promise.all(
      [...this.outputTracks.values()].map((t) =>
        t.source.waitForPlayout().catch(() => {})
      )
    );

    // Meter customer usage per effective payer x distinct target languages + full OpenAI telemetry
    if (speechMs >= 500 && speakerId && turnId && metricsByGroup.size > 0) {
      const listenerGroups = groupActiveListeners(
        this.state.members,
        speakerId,
        sourceCode
      );
      const membersById = new Map(this.state.members.map((m) => [m.id, m]));
      const payerMap = new Map<
        string,
        {
          repListener: string;
          langs: Set<string>;
          metrics: OpenAISessionMetrics[];
        }
      >();

      for (const group of listenerGroups) {
        const groupMetrics = metricsByGroup.get(group.key);
        if (!groupMetrics) continue;
        for (const uid of group.listenerIds) {
          if (this.fundedListeners.size > 0 && !this.fundedListeners.has(uid)) {
            continue;
          }
          const rec = membersById.get(uid);
          const effectivePayer =
            rec?.sponsoredBy ||
            (this.state.sponsorshipEnabled ? this.state.sponsorUserId : null) ||
            uid;
          let bucket = payerMap.get(effectivePayer);
          if (!bucket) {
            bucket = { repListener: uid, langs: new Set(), metrics: [] };
            payerMap.set(effectivePayer, bucket);
          }
          if (!bucket.langs.has(group.targetCode)) {
            bucket.langs.add(group.targetCode);
            bucket.metrics.push(groupMetrics);
          }
        }
      }

      const activeSeconds = Math.max(1, Math.round(speechMs / 1000));
      for (const [payerId, bucket] of payerMap) {
        const firstM = bucket.metrics[0];
        const totalProviderAudio = bucket.metrics.reduce(
          (sum, m) => sum + m.providerAudioSeconds,
          0
        );
        const totalProviderCost = bucket.metrics.reduce(
          (sum, m) => sum + m.estimatedProviderCostUsd,
          0
        );
        const audioInTok = bucket.metrics.reduce(
          (s, m) => s + m.audioInputTokens,
          0
        );
        const audioOutTok = bucket.metrics.reduce(
          (s, m) => s + m.audioOutputTokens,
          0
        );
        const textInTok = bucket.metrics.reduce(
          (s, m) => s + m.textInputTokens,
          0
        );
        const textOutTok = bucket.metrics.reduce(
          (s, m) => s + m.textOutputTokens,
          0
        );
        const latencies = bucket.metrics
          .map((m) => m.firstAudioLatencyMs)
          .filter((v): v is number => v !== null);
        const avgFirstLatency =
          latencies.length > 0
            ? Math.round(
                latencies.reduce((a, b) => a + b, 0) / latencies.length
              )
            : null;
        const totalLatencies = bucket.metrics
          .map((m) => m.totalLatencyMs)
          .filter((v): v is number => v !== null);
        const maxTotalLatency =
          totalLatencies.length > 0 ? Math.max(...totalLatencies) : null;

        await postAppRooms({
          action: "workerUsage",
          roomId: this.roomId,
          activeSpeechSeconds: activeSeconds,
          distinctTranslatedStreams: bucket.langs.size,
          speakerId,
          listenerId: bucket.repListener,
          turnId,
          sourceLanguage: sourceCode,
          targetLanguage: [...bucket.langs].sort().join(","),
          idempotencyKey: `${this.roomId}:${turnId}:${payerId}`,
          modelUsed: firstM?.model ?? "gpt-realtime-translate",
          providerSessionId: firstM?.providerSessionId ?? null,
          providerAudioSeconds: Number(totalProviderAudio.toFixed(2)),
          audioInputTokens: audioInTok,
          audioOutputTokens: audioOutTok,
          textInputTokens: textInTok,
          textOutputTokens: textOutTok,
          estimatedProviderCostUsd: Number(totalProviderCost.toFixed(5)),
          firstAudioLatencyMs: avgFirstLatency,
          totalLatencyMs: maxTotalLatency,
          reconnected: bucket.metrics.some((m) => m.reconnected),
        }).catch((error) => {
          const message =
            error instanceof Error ? error.message : "Could not persist translation usage.";
          console.error(
            `[worker] usage recording failed room=${this.roomId}: ${message}`
          );
          void this.reportError("USAGE_RECORDING_FAILED", message);
        });
      }
    }

    this.activeSpeechMs = 0;
    this.fundedListeners.clear();
    this.drainedTurnId = turnId;
    this.activeTurnId = null;
    this.activeSpeakerId = null;
    this.finishingTurn = null;
  }

  private async reportError(code: string, message: string): Promise<void> {
    await postAppRooms({
      action: "workerError",
      roomId: this.roomId,
      code,
      message,
    }).catch(() => {});
  }

  async close(): Promise<void> {
    this.closed = true;
    const streams = [...this.activeStreams.values()];
    this.activeStreams.clear();
    await Promise.all(streams.map((s) => s.close().catch(() => {})));
    for (const t of this.outputTracks.values()) {
      await t.source.close().catch(() => {});
    }
    this.outputTracks.clear();
    await this.lkRoom.disconnect().catch(() => {});
  }
}

const roomSessions = new Map<string, RoomMediaSession>();
const roomLocks = new Map<string, Promise<unknown>>();

function countGlobalOpenAISessions(): number {
  let total = 0;
  for (const s of roomSessions.values()) total += s.openAISessionCount;
  return total;
}

async function withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
  const prev = roomLocks.get(roomId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  roomLocks.set(roomId, prev.then(() => gate));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function fetchAuthorityState(roomId: string): Promise<{
  room: ServerRoomState;
  config: EngineControlConfig;
}> {
  const envModels = getOpenAIModelsFromEnv();
  const data = await postAppRooms<{
    room: ServerRoomState;
    emergencyShutdown?: boolean;
    engineSettings?: {
      enabledModels?: string[];
      fallbackEnabled?: boolean;
      disabledDirections?: string[];
      enabledLanguages?: string[];
      validatedFallbackLanguages?: string[];
      maxConcurrentSessions?: number;
    };
  }>({ action: "workerState", roomId });

  const es = data.engineSettings;
  const config: EngineControlConfig = {
    emergencyShutdown: Boolean(data.emergencyShutdown),
    maxConcurrentSessions:
      Math.min(
        es?.maxConcurrentSessions ??
          Number(process.env.MAX_CONCURRENT_SESSIONS || 1),
        Number(process.env.MAX_CONCURRENT_SESSIONS || 1)
      ),
    modelsConfig: {
      ...envModels,
      fallbackEnabled:
        es?.fallbackEnabled !== undefined
          ? es.fallbackEnabled
          : envModels.fallbackEnabled,
      enabledModels: es?.enabledModels ?? [envModels.primaryTranslationModel],
      disabledDirections: es?.disabledDirections ?? [],
      enabledLanguages: es?.enabledLanguages ?? [],
      validatedFallbackLanguages: es?.validatedFallbackLanguages ?? [],
    },
  };
  return { room: data.room, config };
}

async function syncRoom(roomId: string): Promise<boolean> {
  return withRoomLock(roomId, async () => {
    const { room, config } = await fetchAuthorityState(roomId);
    let session = roomSessions.get(roomId);
    if (room.state === "ENDED" || room.expires < Date.now()) {
      if (session) {
        await session.close();
        roomSessions.delete(roomId);
      }
      return true;
    }
    if (!session) {
      session = new RoomMediaSession(room, config);
      await session.connect();
      roomSessions.set(roomId, session);
    }
    await session.applyState(room, config);
    return session.isDrainedForCurrentTurn;
  });
}

function isAuthorizedRequest(req: http.IncomingMessage): boolean {
  if (!WORKER_SECRET) return false;
  const auth = req.headers.authorization || "";
  const expected = `Bearer ${WORKER_SECRET}`;
  if (auth.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(auth), Buffer.from(expected));
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 65_536) throw new Error("Payload too large");
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  const envModels = getOpenAIModelsFromEnv();

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, {
      ready: Boolean(process.env.OPENAI_API_KEY && LIVEKIT_URL),
      provider: "openai",
      activeRooms: roomSessions.size,
      activeOpenAISessions: countGlobalOpenAISessions(),
      openAIBudget: await getOpenAIBudgetStatus(),
      models: envModels,
      timestamp: new Date().toISOString(),
    });
  }

  if (req.method === "GET" && url.pathname === "/capabilities") {
    const dedicatedLanguages = GLOBAL_LANGUAGES.filter(
      (l) => l.dedicatedTranslateCode !== null
    ).map((l) => l.code);
    return sendJson(res, 200, {
      provider: "openai",
      models: envModels,
      dedicatedOutputLanguages: dedicatedLanguages,
      totalRegisteredLanguages: GLOBAL_LANGUAGES.length,
    });
  }

  if (req.method === "POST" && url.pathname === "/rooms/sync") {
    if (!isAuthorizedRequest(req)) {
      return sendJson(res, 403, { error: "Worker authorization required." });
    }
    try {
      const body = (await readJsonBody(req)) as { roomId?: string };
      if (
        !body.roomId ||
        !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
          body.roomId
        )
      ) {
        return sendJson(res, 400, { error: "Invalid roomId." });
      }
      const drained = await syncRoom(body.roomId);
      return sendJson(res, 200, { drained });
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Room sync failed.",
      });
    }
  }

  if (req.method === "POST" && url.pathname === "/qa/evaluate") {
    if (!isAuthorizedRequest(req)) {
      return sendJson(res, 403, { error: "Worker authorization required." });
    }
    const budgetKey = `qa:${randomUUID()}`;
    if (!(await reserveOpenAIBudget(budgetKey))) {
      return sendJson(res, 429, {
        error: "The configured daily OpenAI budget has been reached.",
      });
    }
    try {
      const body = (await readJsonBody(req)) as {
        sourceLanguage?: string;
        targetLanguage?: string;
        phrase?: string;
        allowFallbackProbe?: boolean;
        preferQualityFallback?: boolean;
      };
      const result = await runQaEvaluation({
        sourceLanguage: body.sourceLanguage || "sw",
        targetLanguage: body.targetLanguage || "en",
        phrase: body.phrase,
        allowFallbackProbe: Boolean(body.allowFallbackProbe),
        preferQualityFallback: Boolean(body.preferQualityFallback),
      });
      await settleOpenAIBudget(
        budgetKey,
        result.estimatedProviderCostUsd,
        result.outputAudioBytes / (OPENAI_SAMPLE_RATE * 2)
      );
      return sendJson(res, 200, result);
    } catch (err) {
      await releaseOpenAIBudget(budgetKey);
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : "QA evaluation failed.",
      });
    }
  }

  sendJson(res, 404, { error: "Not found" });
});

// Background monitor polling active rooms every 1s & cleaning orphaned rooms
const monitorTimer = setInterval(() => {
  for (const [roomId, sess] of [...roomSessions.entries()]) {
    void syncRoom(roomId).catch(async () => {
      if (Date.now() - sess.lastVerifiedAt > 60_000) {
        await sess.close().catch(() => {});
        roomSessions.delete(roomId);
      }
    });
  }
}, 1000);

async function shutdown(signal: string) {
  console.log(`[worker] received ${signal}, closing ${roomSessions.size} rooms...`);
  clearInterval(monitorTimer);
  server.close();
  await Promise.all(
    [...roomSessions.values()].map((s) => s.close().catch(() => {}))
  );
  roomSessions.clear();
  await disposeLiveKit().catch(() => {});
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// Only bind HTTP server when executed directly (not imported by tests)
if (process.argv[1]?.endsWith("server.ts")) {
  server.listen(PORT, () => {
    console.log(
      `[welingo-audio-worker] listening on :${PORT} (provider=openai, primary=${getOpenAIModelsFromEnv().primaryTranslationModel})`
    );
  });
}
