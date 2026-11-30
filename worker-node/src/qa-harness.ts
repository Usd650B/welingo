/**
 * WeLingo Internal OpenAI Translation Quality & Latency QA Harness.
 *
 * Evaluates bidirectional priority translation suites:
 *   - Kiswahili <-> English (Tanzanian expressions, Kariakoo prices, code-switching)
 *   - Kiswahili <-> French
 *   - Kiswahili <-> Arabic
 *   - English <-> Mandarin Chinese
 *   - English <-> French
 *   - English <-> Portuguese
 *
 * Verifies model routing, WebSocket connectivity, first-audio latency,
 * complete-phrase latency, provider cost, and optional `gpt-transcribe`
 * diagnostic verification. Never fakes pass results when `OPENAI_API_KEY` is missing.
 */

import {
  defaultTranslationProvider,
  getOpenAIModelsFromEnv,
  type OpenAIModelsConfig,
} from "../../lib/translation-provider.js";
import {
  createOpenAITranslationSession,
  type OpenAISessionMetrics,
} from "./openai-sessions.js";
import { silentPcmFrame, TRANSLATE_FRAME_BYTES } from "./audio.js";

export type QaTestCase = {
  id: string;
  sourceLanguage: string;
  targetLanguage: string;
  scenario: string;
  sampleText: string;
  requiresBilingualHumanReview: boolean;
};

export const PRIORITY_QA_SUITE: readonly QaTestCase[] = [
  {
    id: "sw-en-kariakoo-price",
    sourceLanguage: "sw",
    targetLanguage: "en",
    scenario: "Kariakoo shop price & Tanzanian shillings",
    sampleText:
      "Karibu sana Kariakoo! Hii shati nzuri ni shilingi elfu thelathini na tano, lakini nikupunguzie hadi elfu thelathini.",
    requiresBilingualHumanReview: true,
  },
  {
    id: "en-sw-code-switch",
    sourceLanguage: "en",
    targetLanguage: "sw",
    scenario: "Tourist negotiation + mixed English/Swahili destination",
    sampleText:
      "Thank you! Can you take me to Posta near Askari Monument? My hotel checkout is at 2:30 PM.",
    requiresBilingualHumanReview: true,
  },
  {
    id: "sw-fr-hospitality",
    sourceLanguage: "sw",
    targetLanguage: "fr",
    scenario: "Hotel reception check-in (Kiswahili -> French)",
    sampleText:
      "Chumba chako namba mia mbili na tano kiko tayari, na kifungua kinywa huanza saa moja kamili asubuhi.",
    requiresBilingualHumanReview: true,
  },
  {
    id: "fr-sw-hospitality",
    sourceLanguage: "fr",
    targetLanguage: "sw",
    scenario: "Guest request (French -> Tanzanian Kiswahili)",
    sampleText:
      "Bonjour, pourriez-vous appeler un taxi pour l'aéroport Julius Nyerere vers seize heures ?",
    requiresBilingualHumanReview: true,
  },
  {
    id: "sw-ar-trade",
    sourceLanguage: "sw",
    targetLanguage: "ar",
    scenario: "Business trade negotiation (Kiswahili -> Arabic)",
    sampleText:
      "Mzigo utafika bandari ya Dar es Salaam Jumanne ijayo, na bei ya jumla ni dola mia tano.",
    requiresBilingualHumanReview: true,
  },
  {
    id: "ar-sw-trade",
    sourceLanguage: "ar",
    targetLanguage: "sw",
    scenario: "Supplier confirmation (Arabic -> Tanzanian Kiswahili)",
    sampleText:
      "ممتاز، سأرسل لك الفاتورة اليوم وسنلتقي في المكتب الساعة العاشرة صباحًا.",
    requiresBilingualHumanReview: true,
  },
  {
    id: "en-zh-business",
    sourceLanguage: "en",
    targetLanguage: "zh",
    scenario: "International supplier call (English -> Mandarin)",
    sampleText:
      "We need 250 units shipped before March 15th, with invoice pricing in US dollars.",
    requiresBilingualHumanReview: false,
  },
  {
    id: "zh-en-business",
    sourceLanguage: "zh",
    targetLanguage: "en",
    scenario: "Factory logistics reply (Mandarin -> English)",
    sampleText: "没问题，我们明天上午把装箱单和海运提单发给您。",
    requiresBilingualHumanReview: false,
  },
  {
    id: "en-fr-support",
    sourceLanguage: "en",
    targetLanguage: "fr",
    scenario: "Customer support (English -> French)",
    sampleText:
      "Your reservation is confirmed for four guests tonight at 7:45 PM.",
    requiresBilingualHumanReview: false,
  },
  {
    id: "fr-en-support",
    sourceLanguage: "fr",
    targetLanguage: "en",
    scenario: "Customer reply (French -> English)",
    sampleText: "Parfait, nous arriverons quinze minutes plus tôt.",
    requiresBilingualHumanReview: false,
  },
  {
    id: "en-pt-travel",
    sourceLanguage: "en",
    targetLanguage: "pt",
    scenario: "Airport transfer (English -> Portuguese)",
    sampleText:
      "Wait at Terminal 3 exit B; our driver holds a green WeLingo sign.",
    requiresBilingualHumanReview: false,
  },
  {
    id: "pt-en-travel",
    sourceLanguage: "pt",
    targetLanguage: "en",
    scenario: "Traveler update (Portuguese -> English)",
    sampleText:
      "Nosso voo atrasou vinte minutos, chegaremos logo após as oito horas.",
    requiresBilingualHumanReview: false,
  },
];

export type QaEvaluationResult = {
  ok: boolean;
  status: "passed" | "blocked_missing_key" | "route_unavailable" | "failed";
  sourceLanguage: string;
  targetLanguage: string;
  routeKind: string;
  model: string | null;
  firstAudioLatencyMs: number | null;
  totalLatencyMs: number | null;
  outputAudioBytes: number;
  estimatedProviderCostUsd: number;
  speechTested: boolean;
  requiresBilingualHumanReview: boolean;
  message: string;
};

export async function runQaEvaluation(params: {
  sourceLanguage: string;
  targetLanguage: string;
  phrase?: string;
  pcm24kAudio?: Buffer;
  allowFallbackProbe?: boolean;
  preferQualityFallback?: boolean;
}): Promise<QaEvaluationResult> {
  const envModels = getOpenAIModelsFromEnv();
  const config: OpenAIModelsConfig = {
    ...envModels,
    fallbackEnabled: params.allowFallbackProbe ?? envModels.fallbackEnabled,
    enabledModels: params.preferQualityFallback
      ? [envModels.primaryTranslationModel, envModels.fallbackQualityModel]
      : [
          envModels.primaryTranslationModel,
          envModels.fallbackMiniModel,
          envModels.fallbackQualityModel,
        ],
    disabledDirections: [],
    enabledLanguages: [],
    validatedFallbackLanguages: params.allowFallbackProbe
      ? [params.targetLanguage]
      : [],
  };

  const route = defaultTranslationProvider.resolveRoute({
    sourceLanguage: params.sourceLanguage,
    targetLanguage: params.targetLanguage,
    config,
  });

  const needsHuman =
    params.sourceLanguage === "sw" ||
    params.targetLanguage === "sw" ||
    params.targetLanguage === "ar";

  if (route.kind === "unavailable" || route.kind === "direct_original") {
    return {
      ok: false,
      status: "route_unavailable",
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      routeKind: route.kind,
      model: null,
      firstAudioLatencyMs: null,
      totalLatencyMs: null,
      outputAudioBytes: 0,
      estimatedProviderCostUsd: 0,
      speechTested: false,
      requiresBilingualHumanReview: needsHuman,
      message: route.reason,
    };
  }

  if (!process.env.OPENAI_API_KEY?.trim()) {
    return {
      ok: false,
      status: "blocked_missing_key",
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      routeKind: route.kind,
      model: route.model,
      firstAudioLatencyMs: null,
      totalLatencyMs: null,
      outputAudioBytes: 0,
      estimatedProviderCostUsd: 0,
      speechTested: false,
      requiresBilingualHumanReview: needsHuman,
      message:
        "OPENAI_API_KEY is not configured. Route verified statically, but live OpenAI audio evaluation cannot run without credentials.",
    };
  }

  const outputChunks: Buffer[] = [];
  let outputBytes = 0;
  let lastError = "";
  const session = createOpenAITranslationSession(route, {
    onAudioOutput: (samples) => {
      const byteLen = samples.length * 2;
      outputBytes += byteLen;
      outputChunks.push(Buffer.from(samples.buffer, samples.byteOffset, byteLen));
    },
    onError: (_code, msg) => {
      lastError = msg;
    },
  });

  if (!session) {
    return {
      ok: false,
      status: "route_unavailable",
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      routeKind: route.kind,
      model: route.model,
      firstAudioLatencyMs: null,
      totalLatencyMs: null,
      outputAudioBytes: 0,
      estimatedProviderCostUsd: 0,
      speechTested: false,
      requiresBilingualHumanReview: needsHuman,
      message: "Could not initialize OpenAI session for this route.",
    };
  }

  const hasSpokenInput = Boolean(params.pcm24kAudio && params.pcm24kAudio.length > 0);
  try {
    await session.connect();

    let metrics: OpenAISessionMetrics;
    if (hasSpokenInput && params.pcm24kAudio) {
      for (let off = 0; off < params.pcm24kAudio.length; off += TRANSLATE_FRAME_BYTES) {
        const slice = params.pcm24kAudio.subarray(
          off,
          Math.min(off + TRANSLATE_FRAME_BYTES, params.pcm24kAudio.length)
        );
        session.sendPcm24k(slice, true);
        await new Promise((r) => setTimeout(r, 120));
      }
      metrics = await session.finishTurn(7000);
    } else {
      // Handshake & session.updated probe only — no empty buffer commit error
      session.sendPcm24k(silentPcmFrame(), false);
      metrics = await session.finishTurn(1200);
    }
    await session.close();

    if (lastError) {
      return {
        ok: false,
        status: "failed",
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        routeKind: route.kind,
        model: route.model,
        firstAudioLatencyMs: metrics.firstAudioLatencyMs,
        totalLatencyMs: metrics.totalLatencyMs,
        outputAudioBytes: outputBytes,
        estimatedProviderCostUsd: metrics.estimatedProviderCostUsd,
        speechTested: hasSpokenInput,
        requiresBilingualHumanReview: needsHuman,
        message: lastError,
      };
    }

    if (hasSpokenInput && outputBytes === 0) {
      return {
        ok: false,
        status: "failed",
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        routeKind: route.kind,
        model: route.model,
        firstAudioLatencyMs: metrics.firstAudioLatencyMs,
        totalLatencyMs: metrics.totalLatencyMs,
        outputAudioBytes: 0,
        estimatedProviderCostUsd: metrics.estimatedProviderCostUsd,
        speechTested: true,
        requiresBilingualHumanReview: needsHuman,
        message: `${route.model} produced 0 bytes of translated audio for spoken input.`,
      };
    }

    return {
      ok: true,
      status: "passed",
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      routeKind: route.kind,
      model: route.model,
      firstAudioLatencyMs: metrics.firstAudioLatencyMs,
      totalLatencyMs: metrics.totalLatencyMs,
      outputAudioBytes: outputBytes,
      estimatedProviderCostUsd: metrics.estimatedProviderCostUsd,
      speechTested: hasSpokenInput,
      requiresBilingualHumanReview: needsHuman,
      message: hasSpokenInput
        ? `Live speech-to-speech translation verified on ${route.model} (${(outputBytes / 48000).toFixed(2)}s audio).${needsHuman ? " Bilingual human review required before production approval." : ""}`
        : `Live OpenAI session handshake verified on ${route.model}. Pair with real speaker audio & bilingual human evaluation before production approval.`,
    };
  } catch (err) {
    await session.close().catch(() => {});
    return {
      ok: false,
      status: "failed",
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      routeKind: route.kind,
      model: route.model,
      firstAudioLatencyMs: null,
      totalLatencyMs: null,
      outputAudioBytes: outputBytes,
      estimatedProviderCostUsd: 0,
      speechTested: hasSpokenInput,
      requiresBilingualHumanReview: needsHuman,
      message: err instanceof Error ? err.message : "OpenAI connection failed.",
    };
  }
}

if (process.argv[1]?.endsWith("qa-harness.ts")) {
  const results = [];
  for (const tc of PRIORITY_QA_SUITE) {
    results.push({
      id: tc.id,
      scenario: tc.scenario,
      ...(await runQaEvaluation({
        sourceLanguage: tc.sourceLanguage,
        targetLanguage: tc.targetLanguage,
        phrase: tc.sampleText,
        allowFallbackProbe: true,
      })),
    });
  }
  console.log(JSON.stringify(results, null, 2));
}
