import {
  defaultTranslationProvider,
  getOpenAIModelsFromEnv,
} from "../../lib/translation-provider.js";
import { createOpenAITranslationSession } from "./openai-sessions.js";

const models = getOpenAIModelsFromEnv();
const checks = [
  {
    label: "Dedicated translation",
    model: models.primaryTranslationModel,
    source: "sw",
    target: "en",
    fallback: false,
  },
  {
    label: "Economical fallback",
    model: models.fallbackMiniModel,
    source: "en",
    target: "sw",
    fallback: true,
  },
  {
    label: "Quality fallback",
    model: models.fallbackQualityModel,
    source: "en",
    target: "sw",
    fallback: true,
  },
];

let failed = false;
for (const check of checks) {
  const route = defaultTranslationProvider.resolveRoute({
    sourceLanguage: check.source,
    targetLanguage: check.target,
    config: {
      ...models,
      enabledModels: [check.model],
      disabledDirections: [],
      enabledLanguages: ["en", "sw"],
      validatedFallbackLanguages: check.fallback ? ["sw"] : [],
      fallbackEnabled: check.fallback,
    },
  });

  if (
    route.kind !==
      (check.fallback
        ? "openai_realtime_fallback"
        : "openai_dedicated_translation") ||
    route.model !== check.model
  ) {
    console.error(`${check.label}: configured model could not be routed.`);
    failed = true;
    continue;
  }

  const session = createOpenAITranslationSession(route, {
    onAudioOutput: () => {},
    onError: (code, message) => {
      console.error(`${check.label}: ${code}: ${message}`);
    },
  });

  if (!session) {
    console.error(`${check.label}: no OpenAI Realtime session was created.`);
    failed = true;
    continue;
  }

  try {
    await session.connect();
    console.log(`${check.label}: ${check.model} accepted Realtime session.`);
  } catch (error) {
    console.error(
      `${check.label}: ${error instanceof Error ? error.message : String(error)}`
    );
    failed = true;
  } finally {
    await session.close();
  }
}

if (failed) process.exitCode = 1;
