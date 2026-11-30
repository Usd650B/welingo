/**
 * Official OpenAI Realtime WebSocket session engines for WeLingo:
 *
 * 1. `OpenAIDedicatedTranslationSession` (`/v1/realtime/translations`):
 *    - Exclusively for `gpt-realtime-translate` when target language is among the
 *      13 officially supported output languages.
 *    - Sends ONLY supported `session.update` fields (`audio.output.language`,
 *      `audio.input.noise_reduction`) and `session.input_audio_buffer.append`
 *      in 200ms 24kHz mono PCM16 frames.
 *    - NEVER sends custom `instructions`, `voice`, `tools`, or `response.create`.
 *    - Maintains continuous input across short pauses and terminates safely on
 *      prolonged idle timeout to avoid runaway duration charges ($0.034/min).
 *
 * 2. `OpenAIRealtimeFallbackSession` (`/v1/realtime`):
 *    - For `gpt-realtime-2.1-mini` and `gpt-realtime-2.1` when target language is
 *      not supported by `gpt-realtime-translate` (e.g. Tanzanian Kiswahili sw-TZ,
 *      Arabic ar, and global languages) and fallback models are validated/enabled.
 *    - Strictly configured as a WeLingo Interpreter (`tools: []`, `tool_choice: "none"`,
 *      `reasoning: { effort: "low" }`, official Realtime voice).
 *    - Captures exact token counts from `response.done` for accurate cost tracking.
 */

import WebSocket from "ws";
import {
  defaultTranslationProvider,
  type TranslationRouteDecision,
} from "../../lib/translation-provider.js";
import {
  base64PcmToInt16,
  pcm16Rms,
  PcmFrameChunker,
  silentPcmFrame,
  TRANSLATE_FRAME_BYTES,
} from "./audio.js";

export type OpenAISessionMetrics = {
  provider: "openai";
  model: string;
  providerSessionId: string | null;
  providerAudioSeconds: number;
  audioInputTokens: number;
  cachedAudioInputTokens: number;
  audioOutputTokens: number;
  textInputTokens: number;
  textOutputTokens: number;
  estimatedProviderCostUsd: number;
  firstAudioLatencyMs: number | null;
  totalLatencyMs: number | null;
  reconnected: boolean;
};

export interface LiveTranslationStreamSession {
  readonly model: string;
  readonly targetCode: string;
  connect(): Promise<void>;
  sendPcm24k(pcm24kLe: Buffer, isSpeech: boolean): void;
  finishTurn(drainTimeoutMs?: number): Promise<OpenAISessionMetrics>;
  close(): Promise<void>;
}

type StreamCallbacks = {
  onAudioOutput: (pcm24kSamples: Int16Array) => void;
  onError: (code: string, message: string) => void;
};

function requireOpenAIKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    throw new Error("OPENAI_API_KEY is not configured on the audio worker.");
  }
  return key;
}

/**
 * Primary engine: `gpt-realtime-translate` via `/v1/realtime/translations`.
 */
export class OpenAIDedicatedTranslationSession
  implements LiveTranslationStreamSession
{
  readonly model: string;
  readonly targetCode: string;
  private readonly endpoint: string;
  private readonly apiLanguageCode: string;
  private readonly callbacks: StreamCallbacks;
  private readonly chunker = new PcmFrameChunker(TRANSLATE_FRAME_BYTES);

  private ws: WebSocket | null = null;
  private connectedAt = 0;
  private closed = false;
  private reconnected = false;
  private reconnectAttempts = 0;
  private providerSessionId: string | null = null;

  private turnSpeechStartedAt = 0;
  private firstOutputAt = 0;
  private lastAudibleOutputAt = 0;
  private lastSpeechAt = 0;
  private lastInputReceivedAt = 0;
  private draining = false;
  private totalAppendedBytes = 0;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly idleTimeoutMs: number;

  constructor(
    route: Extract<
      TranslationRouteDecision,
      { kind: "openai_dedicated_translation" }
    >,
    callbacks: StreamCallbacks
  ) {
    this.model = route.model;
    this.targetCode = route.target.code;
    this.endpoint = route.endpoint;
    this.apiLanguageCode = route.targetApiLanguageCode;
    this.callbacks = callbacks;
    this.idleTimeoutMs = Number(process.env.OPENAI_IDLE_TIMEOUT_MS || 45_000);
  }

  async connect(): Promise<void> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2 && !this.closed; attempt++) {
      try {
        await this.connectOnce();
        return;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && !this.closed) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  private async connectOnce(): Promise<void> {
    const apiKey = requireOpenAIKey();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.endpoint, {
        headers: { Authorization: `Bearer ${apiKey}` },
        handshakeTimeout: 12_000,
      });
      this.ws = ws;
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);
        if (err) reject(err);
        else resolve();
      };

      const connectTimeout = setTimeout(() => {
        ws.terminate();
        finish(new Error("Timed out connecting to OpenAI Realtime Translation."));
      }, 15_000);

      ws.once("open", () => {
        this.connectedAt = Date.now();
        this.lastSpeechAt = Date.now();
        // Send ONLY officially supported translation session.update fields
        ws.send(
          JSON.stringify({
            type: "session.update",
            session: {
              audio: {
                output: { language: this.apiLanguageCode },
                input: { noise_reduction: { type: "near_field" } },
              },
            },
          })
        );
        this.startTimers();
      });

      ws.once("error", (err) => {
        finish(err instanceof Error ? err : new Error(String(err)));
      });

      ws.on("message", (raw) => {
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(evt.type || "");
        if (!settled) {
          if (type === "session.updated") {
            const sess = evt.session as Record<string, unknown> | undefined;
            if (typeof sess?.id === "string") this.providerSessionId = sess.id;
            finish();
            return;
          }
          if (type === "error") {
            const errObj = evt.error as Record<string, unknown> | undefined;
            finish(
              new Error(
                String(
                  errObj?.message || "OpenAI translation session configuration failed."
                )
              )
            );
            return;
          }
        }
        this.handleParsedMessage(evt);
      });

      ws.on("close", (code) => {
        if (!settled) {
          finish(
            new Error(
              `OpenAI translation socket closed during handshake (${code}).`
            )
          );
          return;
        }
        if (!this.closed && code !== 1000) {
          void this.attemptReconnect();
        }
      });
    });
  }

  private startTimers() {
    this.clearTimers();
    // Keep continuous 200ms input stream ONLY during silent gaps / WebRTC DTX drops
    // (>=320ms since last upstream packet) so live speech frames are never interleaved with zeros.
    this.keepAliveTimer = setInterval(() => {
      if (
        this.closed ||
        this.draining ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      const now = Date.now();
      if (
        this.turnSpeechStartedAt > 0 &&
        now - this.lastInputReceivedAt >= 320 &&
        now - this.lastSpeechAt <= 3500
      ) {
        this.appendFrame(silentPcmFrame(TRANSLATE_FRAME_BYTES));
      }
    }, 200);

    // Safe idle-session termination preventing orphaned billing charges
    this.idleTimer = setInterval(() => {
      if (this.closed) return;
      if (Date.now() - this.lastSpeechAt > this.idleTimeoutMs) {
        void this.close();
      }
    }, 5000);
  }

  private clearTimers() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private async attemptReconnect() {
    if (this.closed || this.reconnectAttempts >= 2) return;
    this.reconnectAttempts += 1;
    this.reconnected = true;
    await new Promise((r) => setTimeout(r, 400 * this.reconnectAttempts));
    if (this.closed) return;
    try {
      await this.connect();
    } catch (err) {
      this.callbacks.onError(
        "OPENAI_RECONNECT_FAILED",
        err instanceof Error ? err.message : "Translation stream disconnected."
      );
    }
  }

  private appendFrame(frame: Buffer) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.totalAppendedBytes += frame.length;
    this.ws.send(
      JSON.stringify({
        type: "session.input_audio_buffer.append",
        audio: frame.toString("base64"),
      })
    );
  }

  sendPcm24k(pcm24kLe: Buffer, isSpeech: boolean): void {
    if (this.closed) return;
    const now = Date.now();
    if (pcm24kLe.length > 0) {
      this.draining = false;
      this.lastInputReceivedAt = now;
    }
    if (isSpeech) {
      if (this.turnSpeechStartedAt === 0) this.turnSpeechStartedAt = now;
      this.lastSpeechAt = now;
    }
    const frames = this.chunker.push(pcm24kLe);
    for (const frame of frames) {
      this.appendFrame(frame);
    }
  }

  private handleParsedMessage(evt: Record<string, unknown>) {
    const type = String(evt.type || "");
    if (type === "session.created" || type === "session.updated") {
      const sess = evt.session as Record<string, unknown> | undefined;
      if (typeof sess?.id === "string") this.providerSessionId = sess.id;
      return;
    }

    // Receive continuous translated speech audio deltas (NEVER emit/persist transcripts)
    if (
      (type === "session.output_audio.delta" ||
        type === "response.output_audio.delta" ||
        type === "output_audio.delta") &&
      typeof evt.delta === "string" &&
      evt.delta.length > 0
    ) {
      const samples = base64PcmToInt16(evt.delta);
      if (samples.length > 0) {
        if (pcm16Rms(samples) >= 0.002) {
          const now = Date.now();
          if (this.firstOutputAt === 0 && this.turnSpeechStartedAt > 0) {
            this.firstOutputAt = now;
          }
          this.lastAudibleOutputAt = now;
        }
        this.callbacks.onAudioOutput(samples);
      }
      return;
    }

    if (type === "error") {
      const errObj = evt.error as Record<string, unknown> | undefined;
      this.callbacks.onError(
        String(errObj?.code || "OPENAI_TRANSLATE_ERROR"),
        String(errObj?.message || "OpenAI translation session error.")
      );
    }
  }

  async finishTurn(drainTimeoutMs = 5500): Promise<OpenAISessionMetrics> {
    this.draining = true;
    const trailing = this.chunker.flushPadded();
    if (trailing) this.appendFrame(trailing);
    // Send two trailing 200ms silence frames immediately so the translation model begins flushing
    this.appendFrame(silentPcmFrame(TRANSLATE_FRAME_BYTES));
    this.appendFrame(silentPcmFrame(TRANSLATE_FRAME_BYTES));

    const startWait = Date.now();
    let extraSilenceSent = 0;
    while (Date.now() - startWait < drainTimeoutMs && !this.closed) {
      if (this.turnSpeechStartedAt > 0 && extraSilenceSent < 25) {
        this.appendFrame(silentPcmFrame(TRANSLATE_FRAME_BYTES));
        extraSilenceSent += 1;
      }
      const quietMs =
        this.lastAudibleOutputAt > 0
          ? Date.now() - this.lastAudibleOutputAt
          : Date.now() - startWait;
      if (this.lastAudibleOutputAt > 0 && quietMs >= 1100) break;
      if (this.turnSpeechStartedAt === 0 && Date.now() - startWait >= 400) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    const metrics = this.snapshotMetrics();
    this.draining = false;
    this.turnSpeechStartedAt = 0;
    this.firstOutputAt = 0;
    this.lastAudibleOutputAt = 0;
    this.totalAppendedBytes = 0;
    return metrics;
  }

  private snapshotMetrics(): OpenAISessionMetrics {
    const streamedSeconds = this.totalAppendedBytes / (24000 * 2);
    const wallSeconds =
      this.connectedAt > 0 ? (Date.now() - this.connectedAt) / 1000 : 0;
    const providerAudioSeconds = Number(
      Math.max(streamedSeconds, Math.min(wallSeconds, streamedSeconds + 1.5)).toFixed(2)
    );
    const estimatedProviderCostUsd = defaultTranslationProvider.estimateCostUsd({
      provider: "openai",
      model: this.model,
      audioDurationSeconds: providerAudioSeconds,
    });
    return {
      provider: "openai",
      model: this.model,
      providerSessionId: this.providerSessionId,
      providerAudioSeconds,
      audioInputTokens: 0,
      cachedAudioInputTokens: 0,
      audioOutputTokens: 0,
      textInputTokens: 0,
      textOutputTokens: 0,
      estimatedProviderCostUsd,
      firstAudioLatencyMs:
        this.firstOutputAt > 0 && this.turnSpeechStartedAt > 0
          ? Math.max(0, this.firstOutputAt - this.turnSpeechStartedAt)
          : null,
      totalLatencyMs:
        this.lastAudibleOutputAt > 0 && this.turnSpeechStartedAt > 0
          ? Math.max(0, this.lastAudibleOutputAt - this.turnSpeechStartedAt)
          : null,
      reconnected: this.reconnected,
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close(1000, "session ended");
    } else if (ws) {
      ws.terminate();
    }
  }
}

/**
 * Fallback interpreter engine: `gpt-realtime-2.1-mini` / `gpt-realtime-2.1`
 * via `/v1/realtime`, strictly constrained to speech-to-speech interpretation.
 */
export class OpenAIRealtimeFallbackSession
  implements LiveTranslationStreamSession
{
  readonly model: string;
  readonly targetCode: string;
  private readonly endpoint: string;
  private readonly voice: string;
  private readonly instructions: string;
  private readonly reasoningEffort: "low";
  private readonly callbacks: StreamCallbacks;

  private ws: WebSocket | null = null;
  private closed = false;
  private reconnected = false;
  private reconnectAttempts = 0;
  private providerSessionId: string | null = null;
  private vadSpeechActive = false;
  private speechDetectedByVad = false;
  private speechSentInTurn = false;
  private responsesInFlight = 0;

  private turnSpeechStartedAt = 0;
  private firstOutputAt = 0;
  private lastOutputAt = 0;
  private lastSpeechAt = 0;
  private totalAppendedBytes = 0;
  private audioInputTokens = 0;
  private cachedAudioInputTokens = 0;
  private audioOutputTokens = 0;
  private textInputTokens = 0;
  private textOutputTokens = 0;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private readonly idleTimeoutMs: number;

  constructor(
    route: Extract<TranslationRouteDecision, { kind: "openai_realtime_fallback" }>,
    callbacks: StreamCallbacks
  ) {
    this.model = route.model;
    this.targetCode = route.target.code;
    this.endpoint = route.endpoint;
    this.voice = route.voice;
    this.instructions = route.instructions;
    this.reasoningEffort = route.reasoningEffort;
    this.callbacks = callbacks;
    this.idleTimeoutMs = Number(process.env.OPENAI_IDLE_TIMEOUT_MS || 45_000);
  }

  async connect(): Promise<void> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2 && !this.closed; attempt++) {
      try {
        await this.connectOnce();
        return;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && !this.closed) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  private async connectOnce(): Promise<void> {
    const apiKey = requireOpenAIKey();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.endpoint, {
        headers: { Authorization: `Bearer ${apiKey}` },
        handshakeTimeout: 12_000,
      });
      this.ws = ws;
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);
        if (err) reject(err);
        else resolve();
      };

      const connectTimeout = setTimeout(() => {
        ws.terminate();
        finish(new Error("Timed out connecting to OpenAI Realtime API."));
      }, 15_000);

      ws.once("open", () => {
        this.lastSpeechAt = Date.now();
        // Strictly configure as a non-conversational interpreter with tools disabled
        ws.send(
          JSON.stringify({
            type: "session.update",
            session: {
              type: "realtime",
              output_modalities: ["audio"],
              instructions: this.instructions,
              tools: [],
              tool_choice: "none",
              reasoning: { effort: this.reasoningEffort },
              audio: {
                input: {
                  format: { type: "audio/pcm", rate: 24000 },
                  noise_reduction: { type: "near_field" },
                  turn_detection: {
                    type: "server_vad",
                    create_response: true,
                    interrupt_response: false,
                    silence_duration_ms: 650,
                  },
                },
                output: {
                  format: { type: "audio/pcm", rate: 24000 },
                  voice: this.voice,
                },
              },
            },
          })
        );
        this.idleTimer = setInterval(() => {
          if (!this.closed && Date.now() - this.lastSpeechAt > this.idleTimeoutMs) {
            void this.close();
          }
        }, 5000);
      });

      ws.once("error", (err) => {
        finish(err instanceof Error ? err : new Error(String(err)));
      });

      ws.on("message", (raw) => {
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(evt.type || "");
        if (!settled) {
          if (type === "session.updated") {
            const sess = evt.session as Record<string, unknown> | undefined;
            if (typeof sess?.id === "string") this.providerSessionId = sess.id;
            finish();
            return;
          }
          if (type === "error") {
            const errObj = evt.error as Record<string, unknown> | undefined;
            finish(
              new Error(
                String(
                  errObj?.message ||
                    "OpenAI Realtime interpreter session configuration failed."
                )
              )
            );
            return;
          }
        }
        this.handleParsedMessage(evt);
      });

      ws.on("close", (code) => {
        if (!settled) {
          finish(
            new Error(
              `OpenAI Realtime socket closed during handshake (${code}).`
            )
          );
          return;
        }
        if (!this.closed && code !== 1000) {
          void this.attemptReconnect();
        }
      });
    });
  }

  private async attemptReconnect() {
    if (this.closed || this.reconnectAttempts >= 2) return;
    this.reconnectAttempts += 1;
    this.reconnected = true;
    await new Promise((r) => setTimeout(r, 400 * this.reconnectAttempts));
    if (this.closed) return;
    try {
      await this.connect();
    } catch (err) {
      this.callbacks.onError(
        "OPENAI_FALLBACK_RECONNECT_FAILED",
        err instanceof Error ? err.message : "Realtime fallback disconnected."
      );
    }
  }

  sendPcm24k(pcm24kLe: Buffer, isSpeech: boolean): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (pcm24kLe.length === 0) return;
    const now = Date.now();
    if (isSpeech) {
      this.speechSentInTurn = true;
      if (this.turnSpeechStartedAt === 0) this.turnSpeechStartedAt = now;
      this.lastSpeechAt = now;
    }
    this.totalAppendedBytes += pcm24kLe.length;
    this.ws.send(
      JSON.stringify({
        type: "input_audio_buffer.append",
        audio: pcm24kLe.toString("base64"),
      })
    );
  }

  private handleParsedMessage(evt: Record<string, unknown>) {
    const type = String(evt.type || "");
    if (type === "session.created" || type === "session.updated") {
      const sess = evt.session as Record<string, unknown> | undefined;
      if (typeof sess?.id === "string") this.providerSessionId = sess.id;
      return;
    }

    if (type === "input_audio_buffer.speech_started") {
      this.vadSpeechActive = true;
      this.speechDetectedByVad = true;
      return;
    }

    if (type === "input_audio_buffer.speech_stopped") {
      this.vadSpeechActive = false;
      return;
    }

    if (type === "response.created") {
      this.responsesInFlight += 1;
      return;
    }

    if (
      (type === "response.output_audio.delta" ||
        type === "response.audio.delta") &&
      typeof evt.delta === "string" &&
      evt.delta.length > 0
    ) {
      const now = Date.now();
      if (this.firstOutputAt === 0 && this.turnSpeechStartedAt > 0) {
        this.firstOutputAt = now;
      }
      this.lastOutputAt = now;
      const samples = base64PcmToInt16(evt.delta);
      if (samples.length > 0) {
        this.callbacks.onAudioOutput(samples);
      }
      return;
    }

    if (type === "response.done") {
      this.responsesInFlight = Math.max(0, this.responsesInFlight - 1);
      const response = evt.response as Record<string, unknown> | undefined;
      const usage = response?.usage as Record<string, unknown> | undefined;
      const inDetails = usage?.input_token_details as
        | Record<string, unknown>
        | undefined;
      const outDetails = usage?.output_token_details as
        | Record<string, unknown>
        | undefined;
      const cachedDetails = inDetails?.cached_tokens_details as
        | Record<string, unknown>
        | undefined;

      this.audioInputTokens += Number(inDetails?.audio_tokens ?? 0);
      this.cachedAudioInputTokens += Number(cachedDetails?.audio_tokens ?? 0);
      this.textInputTokens += Number(inDetails?.text_tokens ?? 0);
      this.audioOutputTokens += Number(outDetails?.audio_tokens ?? 0);
      this.textOutputTokens += Number(outDetails?.text_tokens ?? 0);
      return;
    }

    if (type === "error") {
      const errObj = evt.error as Record<string, unknown> | undefined;
      this.callbacks.onError(
        String(errObj?.code || "OPENAI_REALTIME_ERROR"),
        String(errObj?.message || "OpenAI Realtime interpreter error.")
      );
    }
  }

  async finishTurn(drainTimeoutMs = 7000): Promise<OpenAISessionMetrics> {
    // Under OpenAI GA `server_vad`, OpenAI owns buffer commits and auto-creates
    // responses after `silence_duration_ms` (650ms). Never issue blind manual
    // `input_audio_buffer.commit` on empty/VAD-managed buffers; instead feed up to
    // 800ms of trailing silence so `server_vad` cleanly finalizes any in-progress speech.
    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      (this.vadSpeechActive ||
        (this.speechSentInTurn && Date.now() - this.lastSpeechAt < 750))
    ) {
      for (let i = 0; i < 4 && !this.closed; i++) {
        this.sendPcm24k(silentPcmFrame(TRANSLATE_FRAME_BYTES), false);
        await new Promise((r) => setTimeout(r, 200));
        if (!this.vadSpeechActive && this.responsesInFlight > 0) break;
      }
    }

    const waitStart = Date.now();
    while (Date.now() - waitStart < drainTimeoutMs && !this.closed) {
      const idleForMs =
        this.lastOutputAt > 0
          ? Date.now() - this.lastOutputAt
          : Date.now() - waitStart;
      if (this.responsesInFlight === 0 && !this.vadSpeechActive) {
        if (this.lastOutputAt > 0 && idleForMs >= 900) break;
        if (!this.speechDetectedByVad && Date.now() - waitStart >= 1200) break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    const providerAudioSeconds = Number(
      (this.totalAppendedBytes / (24000 * 2)).toFixed(2)
    );
    const estimatedProviderCostUsd = defaultTranslationProvider.estimateCostUsd({
      provider: "openai",
      model: this.model,
      audioDurationSeconds: providerAudioSeconds,
      audioInputTokens: this.audioInputTokens,
      cachedAudioInputTokens: this.cachedAudioInputTokens,
      audioOutputTokens: this.audioOutputTokens,
      textInputTokens: this.textInputTokens,
      textOutputTokens: this.textOutputTokens,
    });

    const metrics: OpenAISessionMetrics = {
      provider: "openai",
      model: this.model,
      providerSessionId: this.providerSessionId,
      providerAudioSeconds,
      audioInputTokens: this.audioInputTokens,
      cachedAudioInputTokens: this.cachedAudioInputTokens,
      audioOutputTokens: this.audioOutputTokens,
      textInputTokens: this.textInputTokens,
      textOutputTokens: this.textOutputTokens,
      estimatedProviderCostUsd,
      firstAudioLatencyMs:
        this.firstOutputAt > 0 && this.turnSpeechStartedAt > 0
          ? Math.max(0, this.firstOutputAt - this.turnSpeechStartedAt)
          : null,
      totalLatencyMs:
        this.lastOutputAt > 0 && this.turnSpeechStartedAt > 0
          ? Math.max(0, this.lastOutputAt - this.turnSpeechStartedAt)
          : null,
      reconnected: this.reconnected,
    };

    // Reset per-turn counters
    this.vadSpeechActive = false;
    this.speechDetectedByVad = false;
    this.speechSentInTurn = false;
    this.responsesInFlight = 0;
    this.turnSpeechStartedAt = 0;
    this.firstOutputAt = 0;
    this.lastOutputAt = 0;
    this.totalAppendedBytes = 0;
    this.audioInputTokens = 0;
    this.cachedAudioInputTokens = 0;
    this.audioOutputTokens = 0;
    this.textInputTokens = 0;
    this.textOutputTokens = 0;
    return metrics;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close(1000, "session ended");
    } else if (ws) {
      ws.terminate();
    }
  }
}

export function createOpenAITranslationSession(
  route: TranslationRouteDecision,
  callbacks: StreamCallbacks
): LiveTranslationStreamSession | null {
  if (route.kind === "openai_dedicated_translation") {
    return new OpenAIDedicatedTranslationSession(route, callbacks);
  }
  if (route.kind === "openai_realtime_fallback") {
    return new OpenAIRealtimeFallbackSession(route, callbacks);
  }
  return null;
}
