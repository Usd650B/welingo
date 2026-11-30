import {
  DEDICATED_TRANSLATE_OUTPUT_CODES,
  getAvailableOutputLanguages,
  GLOBAL_LANGUAGES,
  isLanguageCode,
  type LanguageCode,
} from "./languages";
import { getPaymentProviderName, validateServerEnv } from "./env";
import { arePaymentsEnabled, getDeploymentMode } from "./app-mode";
import { getAuthProviderStatus } from "./auth-providers";
import { getOpenAIModelsFromEnv } from "./translation-provider";

export type AppMode = "PRELAUNCH" | "PRIVATE_BETA" | "LIVE" | "MAINTENANCE";
export type LaunchStage = "prelaunch" | "live";

/** Canonical campaign launch target: January 1, 2027 00:00 Africa/Dar_es_Salaam (UTC+3). */
export const DEFAULT_LAUNCH_DATE_ISO = "2027-01-01T00:00:00+03:00";
export const LAUNCH_TIMEZONE = "Africa/Dar_es_Salaam";

export type AppSettingsState = {
  appMode: AppMode;
  launchDateIso: string;
  launchTimezone: string;
  earlyAccessCapacity: number;
  emergencyTranslationShutdown: boolean;
  paygGroupEnabled: boolean;
  maxConversationDurationMinutes: number;
  globalDailyProviderSpendCapUsd: number;
  globalMonthlyProviderSpendCapUsd: number;
  enabledLanguages: LanguageCode[];
  enabledModels: string[];
  fallbackEnabled: boolean;
  disabledDirections: string[];
  validatedFallbackLanguages: LanguageCode[];
  maxConcurrentSessions: number;
};

type SettingsStore = {
  override: Partial<AppSettingsState>;
  dbSyncedAt: number;
};

const SETTINGS_CACHE_TTL_MS = 10_000;
const scope = globalThis as typeof globalThis & { welSettings?: SettingsStore };
const settingsStore: SettingsStore = (scope.welSettings ??= {
  override: {},
  dbSyncedAt: 0,
});

function supabaseSettingsEnv() {
  const db = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const role = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!db || !role) return null;
  return { db, role };
}

function parseAppMode(raw: unknown): AppMode | null {
  const s = String(raw || "").trim().toUpperCase();
  if (
    s === "PRELAUNCH" ||
    s === "PRIVATE_BETA" ||
    s === "LIVE" ||
    s === "MAINTENANCE"
  ) {
    return s;
  }
  return null;
}

export function getConfiguredAppMode(): AppMode {
  if (settingsStore.override.appMode) {
    return settingsStore.override.appMode;
  }
  const explicit = parseAppMode(process.env.WELINGO_APP_MODE);
  if (explicit) return explicit;
  if (process.env.WELINGO_LAUNCH_STAGE === "prelaunch") {
    return "PRELAUNCH";
  }
  return "LIVE";
}

export function getLaunchStage(): LaunchStage {
  const mode = getConfiguredAppMode();
  return mode === "PRELAUNCH" ? "prelaunch" : "live";
}

export function getAppSettingsSync(): AppSettingsState {
  const rawDate = process.env.NEXT_PUBLIC_LAUNCH_DATE?.trim() || "";
  const launchDateIso =
    settingsStore.override.launchDateIso ||
    (rawDate && !Number.isNaN(Date.parse(rawDate))
      ? rawDate
      : DEFAULT_LAUNCH_DATE_ISO);
  const envModels = getOpenAIModelsFromEnv();

  return {
    appMode: getConfiguredAppMode(),
    launchDateIso,
    launchTimezone: LAUNCH_TIMEZONE,
    earlyAccessCapacity:
      settingsStore.override.earlyAccessCapacity ??
      (Number(process.env.EARLY_ACCESS_CAPACITY) || 10000),
    emergencyTranslationShutdown:
      settingsStore.override.emergencyTranslationShutdown ??
      process.env.EMERGENCY_TRANSLATION_SHUTDOWN === "true",
    paygGroupEnabled:
      settingsStore.override.paygGroupEnabled ??
      process.env.PAYG_GROUP_ENABLED === "true",
    maxConversationDurationMinutes:
      settingsStore.override.maxConversationDurationMinutes ?? 120,
    globalDailyProviderSpendCapUsd:
      settingsStore.override.globalDailyProviderSpendCapUsd ?? 250,
    globalMonthlyProviderSpendCapUsd:
      settingsStore.override.globalMonthlyProviderSpendCapUsd ?? 5000,
    enabledLanguages: settingsStore.override.enabledLanguages ?? [
      ...DEDICATED_TRANSLATE_OUTPUT_CODES,
      "sw",
      "ar",
    ],
    enabledModels: settingsStore.override.enabledModels ?? [
      envModels.primaryTranslationModel,
      ...(envModels.fallbackEnabled
        ? [envModels.fallbackMiniModel, envModels.fallbackQualityModel]
        : []),
    ],
    fallbackEnabled:
      settingsStore.override.fallbackEnabled ?? envModels.fallbackEnabled,
    disabledDirections: settingsStore.override.disabledDirections ?? [],
    validatedFallbackLanguages:
      settingsStore.override.validatedFallbackLanguages ?? [],
    maxConcurrentSessions:
      settingsStore.override.maxConcurrentSessions ??
      (Number(process.env.MAX_CONCURRENT_SESSIONS) || 50),
  };
}

/**
 * Loads authoritative settings from `public.application_settings` (with a 10s
 * per-instance cache) so admin toggles such as Emergency Translation Shutdown,
 * enabled OpenAI models, and disabled language directions propagate across all
 * Vercel serverless instances and the persistent Node media worker.
 */
export async function loadAppSettings(force = false): Promise<AppSettingsState> {
  const sb = supabaseSettingsEnv();
  const now = Date.now();
  if (!sb || (!force && now - settingsStore.dbSyncedAt < SETTINGS_CACHE_TTL_MS)) {
    return getAppSettingsSync();
  }

  try {
    const res = await fetch(`${sb.db}/rest/v1/application_settings?id=eq.1&limit=1`, {
      headers: { apikey: sb.role, Authorization: `Bearer ${sb.role}` },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return getAppSettingsSync();
    const rows = (await res.json()) as Record<string, unknown>[];
    const row = rows[0];
    if (row) {
      const mode = parseAppMode(row.app_mode);
      const langs = Array.isArray(row.enabled_languages)
        ? row.enabled_languages.filter((c): c is LanguageCode => isLanguageCode(c))
        : undefined;
      const models = Array.isArray(row.enabled_models)
        ? row.enabled_models.map(String).filter(Boolean)
        : undefined;
      const disabledDirs = Array.isArray(row.disabled_directions)
        ? row.disabled_directions.map(String).filter(Boolean)
        : undefined;
      const validatedFallbacks = Array.isArray(row.validated_fallback_languages)
        ? row.validated_fallback_languages.filter((c): c is LanguageCode =>
            isLanguageCode(c)
          )
        : undefined;

      settingsStore.override = {
        ...(mode ? { appMode: mode } : {}),
        ...(typeof row.launch_date_tz === "string"
          ? { launchDateIso: row.launch_date_tz }
          : {}),
        ...(typeof row.early_access_capacity === "number"
          ? { earlyAccessCapacity: row.early_access_capacity }
          : {}),
        emergencyTranslationShutdown: Boolean(row.emergency_translation_shutdown),
        paygGroupEnabled: Boolean(row.payg_group_enabled),
        ...(typeof row.max_conversation_duration_minutes === "number"
          ? { maxConversationDurationMinutes: row.max_conversation_duration_minutes }
          : {}),
        ...(row.global_daily_provider_spend_cap_usd !== undefined
          ? {
              globalDailyProviderSpendCapUsd: Number(
                row.global_daily_provider_spend_cap_usd
              ),
            }
          : {}),
        ...(row.global_monthly_provider_spend_cap_usd !== undefined
          ? {
              globalMonthlyProviderSpendCapUsd: Number(
                row.global_monthly_provider_spend_cap_usd
              ),
            }
          : {}),
        ...(langs && langs.length > 0 ? { enabledLanguages: langs } : {}),
        ...(models && models.length > 0 ? { enabledModels: models } : {}),
        ...(typeof row.fallback_enabled === "boolean"
          ? { fallbackEnabled: row.fallback_enabled }
          : {}),
        ...(disabledDirs ? { disabledDirections: disabledDirs } : {}),
        ...(validatedFallbacks
          ? { validatedFallbackLanguages: validatedFallbacks }
          : {}),
        ...(typeof row.max_concurrent_sessions === "number"
          ? { maxConcurrentSessions: row.max_concurrent_sessions }
          : {}),
      };
      settingsStore.dbSyncedAt = now;
    }
  } catch {
    /* keep last known / env fallback on transient read failure */
  }

  return getAppSettingsSync();
}

export function patchAppSettingsLocal(patch: Partial<AppSettingsState>) {
  settingsStore.override = { ...settingsStore.override, ...patch };
  return getAppSettingsSync();
}

export async function persistAppSettings(
  patch: Partial<AppSettingsState>
): Promise<AppSettingsState> {
  const sb = supabaseSettingsEnv();
  if (sb) {
    const dbPatch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.appMode !== undefined) dbPatch.app_mode = patch.appMode;
    if (patch.launchDateIso !== undefined) {
      dbPatch.launch_date_tz = patch.launchDateIso;
    }
    if (patch.earlyAccessCapacity !== undefined) {
      dbPatch.early_access_capacity = patch.earlyAccessCapacity;
    }
    if (patch.emergencyTranslationShutdown !== undefined) {
      dbPatch.emergency_translation_shutdown = patch.emergencyTranslationShutdown;
    }
    if (patch.paygGroupEnabled !== undefined) {
      dbPatch.payg_group_enabled = patch.paygGroupEnabled;
    }
    if (patch.maxConversationDurationMinutes !== undefined) {
      dbPatch.max_conversation_duration_minutes =
        patch.maxConversationDurationMinutes;
    }
    if (patch.globalDailyProviderSpendCapUsd !== undefined) {
      dbPatch.global_daily_provider_spend_cap_usd =
        patch.globalDailyProviderSpendCapUsd;
    }
    if (patch.globalMonthlyProviderSpendCapUsd !== undefined) {
      dbPatch.global_monthly_provider_spend_cap_usd =
        patch.globalMonthlyProviderSpendCapUsd;
    }
    if (patch.enabledLanguages !== undefined) {
      dbPatch.enabled_languages = patch.enabledLanguages;
    }
    if (patch.enabledModels !== undefined) {
      dbPatch.enabled_models = patch.enabledModels;
    }
    if (patch.fallbackEnabled !== undefined) {
      dbPatch.fallback_enabled = patch.fallbackEnabled;
    }
    if (patch.disabledDirections !== undefined) {
      dbPatch.disabled_directions = patch.disabledDirections;
    }
    if (patch.validatedFallbackLanguages !== undefined) {
      dbPatch.validated_fallback_languages = patch.validatedFallbackLanguages;
    }
    if (patch.maxConcurrentSessions !== undefined) {
      dbPatch.max_concurrent_sessions = patch.maxConcurrentSessions;
    }

    const res = await fetch(`${sb.db}/rest/v1/application_settings?id=eq.1`, {
      method: "PATCH",
      headers: {
        apikey: sb.role,
        Authorization: `Bearer ${sb.role}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(dbPatch),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`Could not persist application settings (${res.status}).`);
    }
    settingsStore.dbSyncedAt = Date.now();
  }

  return patchAppSettingsLocal(patch);
}

export function _resetAppSettingsForTesting() {
  settingsStore.override = {};
  settingsStore.dbSyncedAt = 0;
}

export type PublicAppConfig = {
  deploymentMode: "testing" | "production";
  paymentsEnabled: boolean;
  mode: "live" | "demo";
  appMode: AppMode;
  launchStage: LaunchStage;
  launchDateIso: string | null;
  launchTimezone: string;
  aiProvider: "openai";
  hasSupabase: boolean;
  hasGoogleAuth: boolean;
  hasLiveKit: boolean;
  hasWorker: boolean;
  hasVoicePreview: boolean;
  hasPayments: boolean;
  paymentProvider: "flutterwave" | "stripe" | "sandbox";
  hasStripe: boolean;
  hasEmail: boolean;
  emergencyTranslationShutdown: boolean;
  paygGroupEnabled: boolean;
  verifiedLanguages: LanguageCode[];
  supportedInputLanguagesCount: number;
};

function buildPublicConfig(
  settings: AppSettingsState,
  googleEnabledOverride?: boolean
): PublicAppConfig {
  const env = validateServerEnv();
  const mode = process.env.WELINGO_MODE === "live" ? "live" : "demo";
  const launchStage: LaunchStage =
    settings.appMode === "PRELAUNCH" ? "prelaunch" : "live";

  const availableOutputs = getAvailableOutputLanguages({
    enabledLanguages: settings.enabledLanguages,
    fallbackEnabled: settings.fallbackEnabled,
    validatedFallbackLanguages: settings.validatedFallbackLanguages,
  });

  const paymentProvider = getPaymentProviderName();

  return {
    deploymentMode: getDeploymentMode(),
    paymentsEnabled: arePaymentsEnabled() && env.payments.configured,
    mode,
    appMode: settings.appMode,
    launchStage,
    launchDateIso: settings.launchDateIso,
    launchTimezone: settings.launchTimezone,
    aiProvider: "openai",
    hasSupabase: env.supabase.configured,
    hasGoogleAuth:
      googleEnabledOverride !== undefined
        ? googleEnabledOverride
        : env.googleAuth.configured,
    hasLiveKit: env.livekit.configured,
    hasWorker: env.worker.configured,
    hasVoicePreview: false,
    hasPayments: env.payments.configured,
    paymentProvider,
    hasStripe: paymentProvider === "stripe" && env.payments.configured,
    hasEmail: env.email.configured,
    emergencyTranslationShutdown: settings.emergencyTranslationShutdown,
    paygGroupEnabled: settings.paygGroupEnabled,
    verifiedLanguages: availableOutputs.map((l) => l.code),
    supportedInputLanguagesCount: GLOBAL_LANGUAGES.length,
  };
}

export function getPublicConfig(): PublicAppConfig {
  return buildPublicConfig(getAppSettingsSync());
}

export async function getPublicConfigAsync(): Promise<PublicAppConfig> {
  const [settings, providers] = await Promise.all([
    loadAppSettings(),
    getAuthProviderStatus(),
  ]);
  return buildPublicConfig(settings, providers.google);
}
