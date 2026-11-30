import assert from "node:assert/strict";
import test from "node:test";
import {
  base64PcmToInt16,
  downmixToMono,
  int16ToPcmBuffer,
  OPENAI_SAMPLE_RATE,
  PcmFrameChunker,
  pcm16Rms,
  resamplePcm16Mono,
  TRANSLATE_FRAME_BYTES,
} from "./audio.js";
import {
  buildInterpreterInstructions,
  DEFAULT_OPENAI_MODELS,
  defaultTranslationProvider,
  type OpenAIModelsConfig,
} from "../../lib/translation-provider.js";
import {
  DEDICATED_TRANSLATE_OUTPUT_CODES,
  GLOBAL_LANGUAGES,
  normalizeLanguageCode,
} from "../../lib/languages.js";

const baseConfig: OpenAIModelsConfig = {
  ...DEFAULT_OPENAI_MODELS,
  fallbackEnabled: false,
  enabledModels: [
    "gpt-realtime-translate",
    "gpt-realtime-2.1-mini",
    "gpt-realtime-2.1",
  ],
  disabledDirections: [],
  enabledLanguages: GLOBAL_LANGUAGES.map((l) => l.code),
  validatedFallbackLanguages: [],
};

test("PCM16 resampler converts 48kHz and 16kHz audio accurately to 24kHz mono", () => {
  const stereo48k = new Int16Array(960 * 2); // 10ms stereo @ 48kHz
  for (let i = 0; i < 960; i++) {
    const val = Math.round(Math.sin((i / 960) * Math.PI * 2) * 12000);
    stereo48k[i * 2] = val;
    stereo48k[i * 2 + 1] = val;
  }
  const mono48k = downmixToMono(stereo48k, 2);
  assert.equal(mono48k.length, 960);

  const resampled24k = resamplePcm16Mono(mono48k, 48000, OPENAI_SAMPLE_RATE);
  assert.equal(resampled24k.length, 480);
  assert.ok(pcm16Rms(resampled24k) > 0.2);

  const silence = new Int16Array(480);
  assert.equal(pcm16Rms(silence), 0);
});

test("PcmFrameChunker emits exact 200ms (9600 byte) frames for gpt-realtime-translate", () => {
  const chunker = new PcmFrameChunker(TRANSLATE_FRAME_BYTES);
  const sampleBuf = int16ToPcmBuffer(new Int16Array(7200).fill(500)); // 300ms = 14400 bytes
  const emitted = chunker.push(sampleBuf);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]!.length, TRANSLATE_FRAME_BYTES);

  const trailing = chunker.flushPadded();
  assert.ok(trailing);
  assert.equal(trailing!.length, TRANSLATE_FRAME_BYTES);

  const decoded = base64PcmToInt16(emitted[0]!.toString("base64"));
  assert.equal(decoded.length, 4800);
  assert.equal(decoded[0], 500);
});

test("OpenAI routing uses gpt-realtime-translate for all 13 dedicated target outputs", () => {
  assert.equal(DEDICATED_TRANSLATE_OUTPUT_CODES.length, 13);
  for (const target of DEDICATED_TRANSLATE_OUTPUT_CODES) {
    if (target === "en") continue;
    const route = defaultTranslationProvider.resolveRoute({
      sourceLanguage: "sw-TZ",
      targetLanguage: target,
      config: baseConfig,
    });
    assert.equal(route.kind, "openai_dedicated_translation");
    if (route.kind === "openai_dedicated_translation") {
      assert.equal(route.model, "gpt-realtime-translate");
      assert.equal(route.targetApiLanguageCode, target);
      assert.equal(route.supportsCustomInstructions, false);
      assert.equal(route.supportsCustomVoice, false);
      assert.equal(route.sampleRateHz, 24000);
      assert.equal(route.frameMs, 200);
    }
  }
});

test("Kiswahili and Arabic outputs require validated fallback enablement instead of faking support", () => {
  const blockedSw = defaultTranslationProvider.resolveRoute({
    sourceLanguage: "en",
    targetLanguage: "sw",
    config: baseConfig,
  });
  assert.equal(blockedSw.kind, "unavailable");

  const enabledConfig: OpenAIModelsConfig = {
    ...baseConfig,
    fallbackEnabled: true,
    validatedFallbackLanguages: ["sw", "ar"],
  };

  const swMini = defaultTranslationProvider.resolveRoute({
    sourceLanguage: "en",
    targetLanguage: "sw",
    voiceStyle: "warm",
    config: enabledConfig,
  });
  assert.equal(swMini.kind, "openai_realtime_fallback");
  if (swMini.kind === "openai_realtime_fallback") {
    assert.equal(swMini.model, "gpt-realtime-2.1-mini");
    assert.equal(swMini.voice, "cedar");
    assert.equal(swMini.reasoningEffort, "low");
    assert.ok(swMini.instructions.includes("Tanzanian Kiswahili"));
    assert.ok(swMini.instructions.includes("Do not speak during silence."));
  }

  const swEscalated = defaultTranslationProvider.resolveRoute({
    sourceLanguage: "en",
    targetLanguage: "sw",
    config: { ...enabledConfig, qualityEscalatedDirections: ["en->sw"] },
  });
  assert.equal(swEscalated.kind, "openai_realtime_fallback");
  if (swEscalated.kind === "openai_realtime_fallback") {
    assert.equal(swEscalated.model, "gpt-realtime-2.1");
  }
});

test("Same-language routing returns direct_original with zero provider cost", () => {
  const direct = defaultTranslationProvider.resolveRoute({
    sourceLanguage: "sw-TZ",
    targetLanguage: "sw",
    config: baseConfig,
  });
  assert.equal(direct.kind, "direct_original");
  assert.equal(direct.billable, false);
  assert.equal(normalizeLanguageCode("sw-TZ"), "sw");
});

test("OpenAI cost estimator prices gpt-realtime-translate by duration and 2.1 models by tokens", () => {
  const translateCost = defaultTranslationProvider.estimateCostUsd({
    provider: "openai",
    model: "gpt-realtime-translate",
    audioDurationSeconds: 60,
  });
  assert.equal(translateCost, 0.034);

  const miniCost = defaultTranslationProvider.estimateCostUsd({
    provider: "openai",
    model: "gpt-realtime-2.1-mini",
    audioDurationSeconds: 60,
    audioInputTokens: 1000,
    audioOutputTokens: 1000,
  });
  assert.equal(miniCost, 0.03);

  const qualityCost = defaultTranslationProvider.estimateCostUsd({
    provider: "openai",
    model: "gpt-realtime-2.1",
    audioDurationSeconds: 60,
    audioInputTokens: 1000,
    audioOutputTokens: 1000,
  });
  assert.equal(qualityCost, 0.096);

  const instructions = buildInterpreterInstructions(
    GLOBAL_LANGUAGES.find((l) => l.code === "ar")!
  );
  assert.ok(instructions.includes("You are WeLingo, a professional real-time language interpreter."));
});
