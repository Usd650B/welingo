"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Building2,
  Cpu,
  CreditCard,
  Globe2,
  Mail,
  Play,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import {
  BUSINESS_OFFERING,
  formatMinutes,
  PAYG_PACKAGES,
  PERSONAL_PLANS,
} from "../lib/billing";
import type { AppMode, AppSettingsState } from "../lib/config";
import type { EnvDiagnostics } from "../lib/env";
import { GLOBAL_LANGUAGES } from "../lib/languages";
import type { PaymentEventRecord, PaymentRecord } from "../lib/payments-server";
import type {
  AuditLogRecord,
  OrganizationRecord,
  TranslationEngineMetrics,
  TranslationErrorRecord,
} from "../lib/profile-server";
import type {
  BusinessInquiryRecord,
  EarlyAccessRecord,
  InquiryStatus,
} from "../lib/api-client";

type AdminUserRow = {
  id: string;
  displayName: string;
  email: string | null;
  country: string | null;
  planId: string;
  accountStatus: "active" | "suspended" | "deleted";
  walletSeconds: number;
  isGuest: boolean;
  createdAt: string;
};

type AdminOverviewPayload = {
  settings: AppSettingsState;
  launchStage: "prelaunch" | "live";
  mode: "live" | "demo";
  systemHealth: EnvDiagnostics;
  stats: {
    registeredUsers: number;
    earlyAccessCount: number;
    activeSubscriptions: number;
    confirmedPaymentsCount: number;
    totalRevenueUsd: number;
    totalBilledSeconds: number;
    totalEstimatedProviderCostUsd: number;
    dailyProviderCostUsd: number;
    monthlyProviderCostUsd: number;
    activeConversationsCount: number;
  };
  users: AdminUserRow[];
  inquiries: BusinessInquiryRecord[];
  earlyAccess: EarlyAccessRecord[];
  organizations: OrganizationRecord[];
  payments: PaymentRecord[];
  failedPaymentEvents: PaymentEventRecord[];
  activeConversations: {
    id: string;
    mode: string;
    state: string;
    participantCount: number;
    limit: number;
    createdAt: string;
  }[];
  translationErrors: TranslationErrorRecord[];
  auditLogs: AuditLogRecord[];
  translationEngine?: {
    provider: "openai";
    configuredModels: {
      primaryTranslationModel: string;
      fallbackMiniModel: string;
      fallbackQualityModel: string;
      liveTranscriptionModel: string;
      diagnosticTranscriptionModel: string;
      fallbackEnabled: boolean;
    };
    worker: {
      reachable: boolean;
      ready: boolean;
      activeRooms: number;
      activeOpenAISessions: number;
    };
    metrics: TranslationEngineMetrics;
    availableOutputLanguages: {
      code: string;
      locale: string;
      nativeName: string;
      englishName: string;
      tier: string;
    }[];
    totalRegisteredLanguages: number;
    estimatedContributionMarginUsd: number;
    estimatedContributionMarginPct: number | null;
  };
};

const STATUS_OPTIONS: readonly InquiryStatus[] = [
  "new",
  "contacted",
  "qualified",
  "closed",
];

const APP_MODES: readonly AppMode[] = [
  "PRELAUNCH",
  "PRIVATE_BETA",
  "LIVE",
  "MAINTENANCE",
];

export function AdminDashboardView() {
  const [adminToken, setAdminToken] = useState("");
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsToken, setNeedsToken] = useState(false);

  // Create business organization form
  const [orgName, setOrgName] = useState("");
  const [orgNotes, setOrgNotes] = useState("");
  const [orgCapacity, setOrgCapacity] = useState("15");
  const [allocMinutes, setAllocMinutes] = useState<Record<string, string>>({});
  const [inviteEmails, setInviteEmails] = useState<Record<string, string>>({});

  // Translation Engine controls & internal QA state
  const [disableDirInput, setDisableDirInput] = useState("");
  const [dailyCapInput, setDailyCapInput] = useState("");
  const [monthlyCapInput, setMonthlyCapInput] = useState("");
  const [maxDurationInput, setMaxDurationInput] = useState("");
  const [maxSessionsInput, setMaxSessionsInput] = useState("");
  const [qaSource, setQaSource] = useState("sw");
  const [qaTarget, setQaTarget] = useState("en");
  const [qaBusy, setQaBusy] = useState(false);
  const [qaResult, setQaResult] = useState<string>("");

  async function runQaRouteCheck() {
    setQaBusy(true);
    setQaResult("");
    try {
      const res = await fetch("/api/admin/translation-test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify({
          sourceLanguage: qaSource,
          targetLanguage: qaTarget,
          probeWorker: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "QA check failed.");
      const r = json.route;
      const modelLabel =
        r.kind === "openai_dedicated_translation" ||
        r.kind === "openai_realtime_fallback"
          ? `${r.model} (${r.kind})`
          : `${r.kind}: ${r.reason}`;
      const missingText =
        Array.isArray(json.missing) && json.missing.length > 0
          ? ` Missing live env: ${json.missing.join(", ")}.`
          : "";
      const probeMsg = json.workerProbe?.message
        ? ` Worker: ${json.workerProbe.message}`
        : "";
      setQaResult(`Route ${qaSource}->${qaTarget}: ${modelLabel}.${missingText}${probeMsg}`);
    } catch (err) {
      setQaResult(err instanceof Error ? err.message : "QA check failed.");
    } finally {
      setQaBusy(false);
    }
  }

  const fetchOverview = useCallback(async (tokenToUse: string) => {
    const res = await fetch("/api/admin/overview", {
      cache: "no-store",
      headers: tokenToUse ? { "x-admin-token": tokenToUse } : undefined,
    });
    const json = await res.json();
    return { status: res.status, ok: res.ok, json };
  }, []);

  const load = useCallback(
    async (tokenOverride?: string) => {
      setLoading(true);
      setError("");
      try {
        const { status, ok, json } = await fetchOverview(
          tokenOverride ?? adminToken
        );
        if (status === 403) {
          setNeedsToken(true);
          setError(json.error || "Admin authorization required.");
          setData(null);
          return;
        }
        if (!ok) {
          throw new Error(json.error || "Could not load admin dashboard.");
        }
        setNeedsToken(false);
        setData(json as AdminOverviewPayload);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not load admin dashboard."
        );
      } finally {
        setLoading(false);
      }
    },
    [adminToken, fetchOverview]
  );

  useEffect(() => {
    let alive = true;
    void fetchOverview("")
      .then(({ status, ok, json }) => {
        if (!alive) return;
        if (status === 403) {
          setNeedsToken(true);
          setError(json.error || "Admin authorization required.");
          setData(null);
        } else if (!ok) {
          setError(json.error || "Could not load admin dashboard.");
        } else {
          setNeedsToken(false);
          setData(json as AdminOverviewPayload);
        }
      })
      .catch((err) => {
        if (alive) {
          setError(
            err instanceof Error ? err.message : "Could not load admin dashboard."
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [fetchOverview]);

  async function runAdminAction(
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/overview", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          ...(adminToken ? { "x-admin-token": adminToken } : {}),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed.");
      setNotice(successMsg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    }
  }

  return (
    <div className="min-h-svh bg-[var(--bg-sidebar)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-main)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <BrandLogo href="/" size="sm" />
            <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--brand-text)]">
              Admin
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <Link
              href="/talk"
              className="inline-flex min-h-[38px] items-center rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
            >
              Open app
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-5 py-8 sm:px-6 lg:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)] sm:text-3xl">
            WeLingo Operations &amp; Platform Administration
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Live operational metrics, payments, usage &amp; provider costs,
            business organizations, sales inquiries, and safety controls.
            Conversation audio and content are never accessible here.
          </p>
        </div>

        {needsToken && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load(adminToken);
            }}
            className="max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-6"
          >
            <p className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--brand)]" />
              Admin authorization required
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Enter <code>ADMIN_ACCESS_TOKEN</code> or sign in with an account
              listed in <code>ADMIN_EMAILS</code>.
            </p>
            <div className="mt-4 flex gap-2">
              <input
                type="password"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Admin token"
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)]"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-full bg-[var(--brand)] px-5 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
              >
                Unlock
              </button>
            </div>
            {error && (
              <p className="mt-2 text-xs font-medium text-[var(--danger-text)]">
                {error}
              </p>
            )}
          </form>
        )}

        {notice && (
          <p
            role="status"
            className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-sm font-medium text-[var(--brand-text)]"
          >
            {notice}
          </p>
        )}

        {!needsToken && error && (
          <p
            role="alert"
            className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-sm font-medium text-[var(--danger-text)]"
          >
            {error}
          </p>
        )}

        {loading && !data && !needsToken && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)]"
              />
            ))}
          </div>
        )}

        {data && (
          <>
            {/* KPI Summary Grid */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Users className="h-3.5 w-3.5 text-[var(--brand)]" />
                  Users &amp; Early Access
                </p>
                <p className="mt-2 text-2xl font-semibold text-[var(--text-primary)]">
                  {data.stats.registeredUsers}
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {data.stats.earlyAccessCount} early-access ·{" "}
                  {data.stats.activeSubscriptions} active plans
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <CreditCard className="h-3.5 w-3.5 text-[var(--brand)]" />
                  Confirmed Revenue
                </p>
                <p className="mt-2 text-2xl font-semibold text-[var(--text-primary)]">
                  ${data.stats.totalRevenueUsd.toFixed(2)}
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {data.stats.confirmedPaymentsCount} confirmed ·{" "}
                  {data.failedPaymentEvents.length} failed events
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Activity className="h-3.5 w-3.5 text-[var(--brand)]" />
                  Usage &amp; Est. Provider Cost
                </p>
                <p className="mt-2 text-2xl font-semibold text-[var(--text-primary)]">
                  {formatMinutes(data.stats.totalBilledSeconds)}
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Est. cost: ${data.stats.totalEstimatedProviderCostUsd.toFixed(4)}
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Building2 className="h-3.5 w-3.5 text-[var(--brand)]" />
                  Active Calls &amp; Inquiries
                </p>
                <p className="mt-2 text-2xl font-semibold text-[var(--text-primary)]">
                  {data.stats.activeConversationsCount} live
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {data.inquiries.length} sales inquiries ·{" "}
                  {data.organizations.length} orgs
                </p>
              </div>
            </div>

            {/* Platform Mode & Emergency Cost Controls */}
            <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Application Mode &amp; Safety Controls
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    New account free minutes: 0 (paid translation only). Target
                    launch: Jan 1, 2027 ({data.settings.launchTimezone}).
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="admin-kill-switch"
                  onClick={() =>
                    void runAdminAction(
                      {
                        action: "update_settings",
                        emergencyTranslationShutdown:
                          !data.settings.emergencyTranslationShutdown,
                      },
                      data.settings.emergencyTranslationShutdown
                        ? "Translation resumed."
                        : "Emergency translation shutdown ACTIVATED."
                    )
                  }
                  className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 text-xs font-medium transition ${
                    data.settings.emergencyTranslationShutdown
                      ? "bg-[var(--danger)] text-white"
                      : "border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger-text)] hover:opacity-90"
                  }`}
                >
                  <Power className="h-4 w-4" />
                  {data.settings.emergencyTranslationShutdown
                    ? "KILL SWITCH ACTIVE — Resume Translation"
                    : "Emergency Translation Shutdown"}
                </button>
              </div>

              <div className="mt-5 grid gap-4 md:grid-cols-3">
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Application Mode
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {APP_MODES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          void runAdminAction(
                            { action: "update_settings", appMode: m },
                            `Application mode switched to ${m}.`
                          )
                        }
                        className={`rounded-full px-3 py-1.5 text-[11px] font-medium transition ${
                          data.settings.appMode === m
                            ? "bg-[var(--brand)] text-[var(--brand-fg)]"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Global Provider Spend Caps
                  </p>
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">
                    Daily: ${data.stats.dailyProviderCostUsd.toFixed(2)} / $
                    {data.settings.globalDailyProviderSpendCapUsd}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Monthly: ${data.stats.monthlyProviderCostUsd.toFixed(2)} / $
                    {data.settings.globalMonthlyProviderSpendCapUsd}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void runAdminAction(
                        {
                          action: "update_settings",
                          paygGroupEnabled: !data.settings.paygGroupEnabled,
                        },
                        `PAYG group access ${
                          !data.settings.paygGroupEnabled ? "enabled" : "disabled"
                        }.`
                      )
                    }
                    className="mt-3 text-xs font-medium text-[var(--brand-text)] hover:underline"
                  >
                    PAYG Group Talk:{" "}
                    {data.settings.paygGroupEnabled ? "Enabled" : "1-to-1 only"}
                  </button>
                </div>

                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    System Health ({data.systemHealth.environment})
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    {(
                      [
                        ["OpenAI", data.systemHealth.aiProviders.configured],
                        ["Supabase", data.systemHealth.supabase.configured],
                        ["LiveKit", data.systemHealth.livekit.configured],
                        ["Worker", data.systemHealth.worker.configured],
                        [
                          `Pay (${data.systemHealth.payments.provider})`,
                          data.systemHealth.payments.configured,
                        ],
                        ["Email", data.systemHealth.email.configured],
                      ] as const
                    ).map(([label, ok]) => (
                      <span
                        key={label}
                        className={`rounded-full px-2.5 py-0.5 font-medium ${
                          ok
                            ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                            : "bg-[var(--warning-soft)] text-[var(--warning-text)]"
                        }`}
                      >
                        {label}: {ok ? "Ready" : "Missing env"}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* OpenAI Real-Time Translation Engine Operations */}
            {data.translationEngine && (
              <section
                data-testid="admin-translation-engine"
                className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                      <Cpu className="h-4 w-4 text-[var(--brand)]" />
                      Translation Engine (OpenAI Exclusive)
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Real operational metrics from Supabase &amp; persistent Node
                      media worker — zero simulated statistics.
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-medium ${
                      data.translationEngine.worker.ready
                        ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    Worker:{" "}
                    {data.translationEngine.worker.ready
                      ? `Online (${data.translationEngine.worker.activeOpenAISessions} OpenAI sessions)`
                      : "Not connected"}
                  </span>
                </div>

                {/* Live Engine KPI Row */}
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Active OpenAI Sessions
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      {data.translationEngine.worker.activeOpenAISessions} /{" "}
                      {data.settings.maxConcurrentSessions}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Translation Minutes
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      {formatMinutes(
                        data.translationEngine.metrics.totalCustomerSeconds
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Est. API Spending
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      $
                      {data.translationEngine.metrics.totalProviderCostUsd.toFixed(
                        4
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Est. Margin
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      $
                      {data.translationEngine.estimatedContributionMarginUsd.toFixed(
                        2
                      )}
                      {data.translationEngine.estimatedContributionMarginPct !==
                        null && (
                        <span className="ml-1 text-xs font-normal text-[var(--brand-text)]">
                          ({data.translationEngine.estimatedContributionMarginPct}
                          %)
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Latency (Avg / P95)
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      {data.translationEngine.metrics.avgFirstAudioLatencyMs !==
                      null
                        ? `${data.translationEngine.metrics.avgFirstAudioLatencyMs}ms / ${
                            data.translationEngine.metrics
                              .p95FirstAudioLatencyMs ?? "—"
                          }ms`
                        : "—"}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Errors / Reconnects
                    </p>
                    <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      {data.translationEngine.metrics.failedTranslationsCount} ·{" "}
                      {data.translationEngine.metrics.reconnectionRatePct}%
                    </p>
                  </div>
                </div>

                {/* Model Toggles, Fallback Validation & Limits */}
                <div className="mt-5 grid gap-4 lg:grid-cols-3">
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      OpenAI Model Controls
                    </p>
                    <div className="mt-3 space-y-2">
                      {[
                        data.translationEngine.configuredModels
                          .primaryTranslationModel,
                        data.translationEngine.configuredModels
                          .fallbackMiniModel,
                        data.translationEngine.configuredModels
                          .fallbackQualityModel,
                      ].map((modelName) => {
                        const active =
                          data.settings.enabledModels.includes(modelName);
                        return (
                          <button
                            key={modelName}
                            type="button"
                            onClick={() => {
                              const next = active
                                ? data.settings.enabledModels.filter(
                                    (m) => m !== modelName
                                  )
                                : [...data.settings.enabledModels, modelName];
                              if (next.length === 0) return;
                              void runAdminAction(
                                { action: "update_settings", enabledModels: next },
                                `${modelName} ${active ? "disabled" : "enabled"}.`
                              );
                            }}
                            className="flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs"
                          >
                            <span className="font-mono text-[var(--text-primary)]">
                              {modelName}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                active
                                  ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                                  : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                              }`}
                            >
                              {active ? "Enabled" : "Off"}
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          void runAdminAction(
                            {
                              action: "update_settings",
                              fallbackEnabled: !data.settings.fallbackEnabled,
                            },
                            `Realtime 2.1 fallback models ${
                              !data.settings.fallbackEnabled
                                ? "enabled"
                                : "disabled"
                            }.`
                          )
                        }
                        className="mt-1 flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs font-medium text-[var(--text-primary)]"
                      >
                        <span>Allow validated fallback outputs</span>
                        <span className="text-[var(--brand-text)]">
                          {data.settings.fallbackEnabled ? "On" : "Off"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Spending, Duration & Concurrency Limits */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const patch: Record<string, unknown> = {
                        action: "update_settings",
                      };
                      if (dailyCapInput)
                        patch.globalDailyProviderSpendCapUsd = Number(dailyCapInput);
                      if (monthlyCapInput)
                        patch.globalMonthlyProviderSpendCapUsd =
                          Number(monthlyCapInput);
                      if (maxDurationInput)
                        patch.maxConversationDurationMinutes =
                          Number(maxDurationInput);
                      if (maxSessionsInput)
                        patch.maxConcurrentSessions = Number(maxSessionsInput);
                      void runAdminAction(patch, "Engine limits updated.");
                    }}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                  >
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      Spending, Duration &amp; Concurrency Limits
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <input
                        type="number"
                        min={1}
                        placeholder={`Daily cap ($${data.settings.globalDailyProviderSpendCapUsd})`}
                        value={dailyCapInput}
                        onChange={(e) => setDailyCapInput(e.target.value)}
                        className="min-h-[36px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        min={1}
                        placeholder={`Monthly ($${data.settings.globalMonthlyProviderSpendCapUsd})`}
                        value={monthlyCapInput}
                        onChange={(e) => setMonthlyCapInput(e.target.value)}
                        className="min-h-[36px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        min={10}
                        max={480}
                        placeholder={`Max min (${data.settings.maxConversationDurationMinutes})`}
                        value={maxDurationInput}
                        onChange={(e) => setMaxDurationInput(e.target.value)}
                        className="min-h-[36px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        placeholder={`Max sessions (${data.settings.maxConcurrentSessions})`}
                        value={maxSessionsInput}
                        onChange={(e) => setMaxSessionsInput(e.target.value)}
                        className="min-h-[36px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-[var(--text-primary)]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                    >
                      Save limits
                    </button>
                  </form>

                  {/* Disable Directions & Enable Validated Global Languages */}
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Globe2 className="h-3.5 w-3.5 text-[var(--brand)]" />
                      Language Directions ({data.translationEngine.availableOutputLanguages.length}/
                      {data.translationEngine.totalRegisteredLanguages} outputs)
                    </p>
                    <div className="mt-2.5 flex gap-1.5">
                      <input
                        type="text"
                        value={disableDirInput}
                        onChange={(e) => setDisableDirInput(e.target.value)}
                        placeholder="Disable e.g. en->sw"
                        className="min-h-[36px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const dir = disableDirInput.trim().toLowerCase();
                          if (!dir) return;
                          void runAdminAction(
                            {
                              action: "update_settings",
                              disabledDirections: [
                                ...data.settings.disabledDirections,
                                dir,
                              ],
                            },
                            `Disabled direction ${dir}.`
                          );
                          setDisableDirInput("");
                        }}
                        className="rounded-full bg-[var(--bg-main)] px-3 text-xs font-medium text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                      >
                        Block
                      </button>
                    </div>
                    {data.settings.disabledDirections.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {data.settings.disabledDirections.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                {
                                  action: "update_settings",
                                  disabledDirections:
                                    data.settings.disabledDirections.filter(
                                      (x) => x !== d
                                    ),
                                },
                                `Re-enabled direction ${d}.`
                              )
                            }
                            className="rounded-full bg-[var(--danger-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--danger-text)]"
                          >
                            {d} ×
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="mt-3 text-[11px] text-[var(--text-secondary)]">
                      Toggle validated fallback output (after QA):
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {["sw", "ar", "am", "yo", "tr", "th"].map((code) => {
                        const on =
                          data.settings.validatedFallbackLanguages.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => {
                              const next = on
                                ? data.settings.validatedFallbackLanguages.filter(
                                    (c) => c !== code
                                  )
                                : [
                                    ...data.settings.validatedFallbackLanguages,
                                    code,
                                  ];
                              const nextEnabled = on
                                ? data.settings.enabledLanguages
                                : [...new Set([...data.settings.enabledLanguages, code])];
                              void runAdminAction(
                                {
                                  action: "update_settings",
                                  validatedFallbackLanguages: next,
                                  enabledLanguages: nextEnabled,
                                },
                                `${code} fallback output ${
                                  on ? "removed" : "validated & enabled"
                                }.`
                              );
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                              on
                                ? "bg-[var(--brand)] text-[var(--brand-fg)]"
                                : "border border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Per-Model & Per-Direction Cost Tables + Internal QA Tester */}
                <div className="mt-5 grid gap-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      Cost &amp; Latency by Model &amp; Direction
                    </p>
                    {data.translationEngine.metrics.byModel.length === 0 ? (
                      <p className="mt-2 text-xs text-[var(--text-secondary)]">
                        No live OpenAI translation sessions recorded yet.
                      </p>
                    ) : (
                      <div className="mt-2.5 space-y-1.5 text-xs">
                        {data.translationEngine.metrics.byModel.map((m) => (
                          <div
                            key={m.model}
                            className="flex items-center justify-between rounded-xl bg-[var(--bg-main)] px-3 py-2"
                          >
                            <span className="font-mono text-[var(--text-primary)]">
                              {m.model}
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              {m.sessions} turns · ${m.estimatedCostUsd.toFixed(4)} ·{" "}
                              {m.avgLatencyMs ? `${m.avgLatencyMs}ms` : "—"}
                            </span>
                          </div>
                        ))}
                        {data.translationEngine.metrics.byDirection
                          .slice(0, 6)
                          .map((d) => (
                            <div
                              key={d.direction}
                              className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3 py-1.5"
                            >
                              <span className="font-mono text-[var(--text-primary)]">
                                {d.direction}
                              </span>
                              <span className="text-[var(--text-secondary)]">
                                {formatMinutes(d.customerSeconds)} · $
                                {d.estimatedCostUsd.toFixed(4)}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Internal Translation QA Evaluator */}
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">
                      Internal Translation Route &amp; Worker QA Check
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      Verify automatic model routing &amp; live OpenAI handshake for
                      any pair before approving production output.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <select
                        aria-label="QA source language"
                        value={qaSource}
                        onChange={(e) => setQaSource(e.target.value)}
                        className="min-h-[36px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-xs text-[var(--text-primary)]"
                      >
                        {GLOBAL_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.englishName} ({l.code})
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-[var(--text-muted)]">→</span>
                      <select
                        aria-label="QA target language"
                        value={qaTarget}
                        onChange={(e) => setQaTarget(e.target.value)}
                        className="min-h-[36px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 text-xs text-[var(--text-primary)]"
                      >
                        {GLOBAL_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.englishName} ({l.code})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={qaBusy}
                        onClick={() => void runQaRouteCheck()}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)] disabled:opacity-60"
                      >
                        <Play className="h-3 w-3" />
                        {qaBusy ? "Testing..." : "Evaluate"}
                      </button>
                    </div>
                    {qaResult && (
                      <p className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {qaResult}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* Business Sales Inquiries */}
            <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Business sales inquiries ({data.inquiries.length})
              </h2>

              {data.inquiries.length === 0 ? (
                <p className="mt-4 text-sm text-[var(--text-secondary)]">
                  No business sales inquiries yet.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  {data.inquiries.map((inq) => (
                    <article
                      key={inq.id}
                      data-testid="admin-inquiry-item"
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5"
                    >
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div>
                          <p className="text-base font-semibold text-[var(--text-primary)]">
                            {inq.companyName}{" "}
                            <span className="text-xs font-normal text-[var(--text-secondary)]">
                              · {inq.employeeEstimate}
                            </span>
                          </p>
                          <p className="mt-0.5 text-sm text-[var(--text-primary)]">
                            {inq.fullName} · {inq.workEmail}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            {inq.country} · {inq.phoneOrWhatsapp} ·{" "}
                            {new Date(inq.createdAt).toLocaleString()}
                          </p>
                        </div>

                        <select
                          aria-label={`Status for ${inq.companyName}`}
                          value={inq.status}
                          onChange={(e) =>
                            void runAdminAction(
                              {
                                action: "update_inquiry_status",
                                id: inq.id,
                                status: e.target.value,
                              },
                              `Updated ${inq.companyName} status.`
                            )
                          }
                          className="min-h-[38px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 text-xs font-medium text-[var(--text-primary)]"
                        >
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>

                      <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                        {inq.businessNeeds}
                      </p>

                      <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <Mail className="h-3 w-3" />
                        Confirmation email:{" "}
                        {inq.confirmationEmailSent
                          ? "Sent"
                          : "Not sent (email service awaiting credentials)"}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Business Organizations Management */}
            <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Business Organizations (Custom Pricing)
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Create business accounts, record negotiated pricing, allocate
                purchased translation minutes, and invite employees.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!orgName.trim()) return;
                  void runAdminAction(
                    {
                      action: "create_organization",
                      name: orgName,
                      negotiatedPricingNotes: orgNotes,
                      maxGroupParticipants: Number(orgCapacity) || 15,
                    },
                    `Created organization "${orgName}".`
                  );
                  setOrgName("");
                  setOrgNotes("");
                }}
                className="mt-4 grid gap-3 sm:grid-cols-4"
              >
                <input
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Organization name"
                  className="min-h-[42px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={orgNotes}
                  onChange={(e) => setOrgNotes(e.target.value)}
                  placeholder="Negotiated agreement notes"
                  className="min-h-[42px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm text-[var(--text-primary)] sm:col-span-2"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={orgCapacity}
                    onChange={(e) => setOrgCapacity(e.target.value)}
                    aria-label="Max group participants"
                    className="min-h-[42px] w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-sm text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-full bg-[var(--brand)] px-4 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create
                  </button>
                </div>
              </form>

              {data.organizations.length > 0 && (
                <div className="mt-5 space-y-3">
                  {data.organizations.map((org) => (
                    <div
                      key={org.id}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[var(--text-primary)]">
                            {org.name}{" "}
                            <span className="text-xs font-normal text-[var(--text-secondary)]">
                              · Capacity {org.maxGroupParticipants} ·{" "}
                              {formatMinutes(org.walletSeconds)}
                            </span>
                          </p>
                          {org.negotiatedPricingNotes && (
                            <p className="text-xs text-[var(--text-secondary)]">
                              {org.negotiatedPricingNotes}
                            </p>
                          )}
                        </div>
                        <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--brand-text)]">
                          QR: {org.brandedQrSlug}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        <input
                          type="number"
                          min={10}
                          placeholder="Minutes to allocate"
                          value={allocMinutes[org.id] || ""}
                          onChange={(e) =>
                            setAllocMinutes((prev) => ({
                              ...prev,
                              [org.id]: e.target.value,
                            }))
                          }
                          className="min-h-[38px] w-40 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 text-xs text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const mins = Number(allocMinutes[org.id] || 0);
                            if (mins > 0) {
                              void runAdminAction(
                                {
                                  action: "allocate_org_minutes",
                                  organizationId: org.id,
                                  minutes: mins,
                                },
                                `Allocated ${mins} minutes to ${org.name}.`
                              );
                            }
                          }}
                          className="min-h-[38px] rounded-full bg-[var(--brand)] px-3.5 text-xs font-medium text-[var(--brand-fg)] hover:bg-[var(--brand-hover)]"
                        >
                          Allocate minutes
                        </button>

                        <input
                          type="email"
                          placeholder="Invite employee email"
                          value={inviteEmails[org.id] || ""}
                          onChange={(e) =>
                            setInviteEmails((prev) => ({
                              ...prev,
                              [org.id]: e.target.value,
                            }))
                          }
                          className="min-h-[38px] w-48 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 text-xs text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const em = (inviteEmails[org.id] || "").trim();
                            if (em) {
                              void runAdminAction(
                                {
                                  action: "invite_org_member",
                                  organizationId: org.id,
                                  email: em,
                                  role: "employee",
                                },
                                `Invited ${em} to ${org.name}.`
                              );
                            }
                          }}
                          className="min-h-[38px] rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          Invite employee
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Users, Payments, Errors & Audit Trail */}
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Registered Users ({data.users.length})
                </h2>
                {data.users.length === 0 ? (
                  <p className="mt-3 text-xs text-[var(--text-secondary)]">
                    No users yet.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-[var(--border-subtle)] text-xs">
                    {data.users.slice(0, 12).map((u) => (
                      <li
                        key={u.id}
                        className="flex items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[var(--text-primary)]">
                            {u.displayName || "Guest"}{" "}
                            <span className="font-normal text-[var(--text-secondary)]">
                              · {u.planId} · {formatMinutes(u.walletSeconds)}
                            </span>
                          </p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">
                            {u.email || "Anonymous guest"} · {u.accountStatus}
                          </p>
                        </div>
                        {u.accountStatus !== "deleted" && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAdminAction(
                                {
                                  action: "update_user_status",
                                  userId: u.id,
                                  status:
                                    u.accountStatus === "active"
                                      ? "suspended"
                                      : "active",
                                },
                                `User status updated.`
                              )
                            }
                            className="shrink-0 rounded-full border border-[var(--border-subtle)] px-3 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            {u.accountStatus === "active"
                              ? "Suspend"
                              : "Activate"}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Payments, Failed Events &amp; Translation Errors
                </h2>

                {data.failedPaymentEvents.length > 0 && (
                  <div className="mt-3 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger-text)]">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Failed payment events ({data.failedPaymentEvents.length})
                    </p>
                    <ul className="mt-1.5 space-y-1">
                      {data.failedPaymentEvents.slice(0, 5).map((e) => (
                        <li key={e.id}>
                          {e.provider} · {e.eventType}:{" "}
                          {e.errorMessage || "Failed"}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {data.translationErrors.length > 0 && (
                  <div className="mt-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-soft)] p-3 text-xs text-[var(--warning-text)]">
                    <p className="font-semibold">
                      Translation errors ({data.translationErrors.length})
                    </p>
                    <ul className="mt-1 space-y-1">
                      {data.translationErrors.slice(0, 5).map((e) => (
                        <li key={e.id}>
                          {e.code}: {e.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <h3 className="mt-4 text-xs font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                  Recent Audit Log
                </h3>
                {data.auditLogs.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">
                    No admin audit actions recorded yet.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--border-subtle)] text-xs">
                    {data.auditLogs.slice(0, 8).map((log) => (
                      <li key={log.id} className="py-2">
                        <span className="font-medium text-[var(--text-primary)]">
                          {log.action}
                        </span>{" "}
                        <span className="text-[var(--text-secondary)]">
                          by {log.actorEmail || "admin"} ·{" "}
                          {new Date(log.createdAt).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Authoritative Pricing Reference */}
            <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 sm:p-6">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Active Pricing Configuration (Single Source of Truth)
              </h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {PERSONAL_PLANS.map((plan) => (
                  <div
                    key={plan.id}
                    className={`rounded-2xl border p-4 text-xs ${
                      plan.recommended
                        ? "border-[var(--brand-border)] bg-[var(--brand-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    }`}
                  >
                    <p className="font-semibold text-[var(--text-primary)]">
                      {plan.name} {plan.recommended ? "(Recommended)" : ""}
                    </p>
                    <p className="mt-1 text-[var(--text-primary)]">
                      {plan.priceLabel}/month · {plan.includedMinutes} min
                    </p>
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      Up to {plan.maxGroupParticipants} participants
                    </p>
                  </div>
                ))}
                <div className="rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-4 text-xs">
                  <p className="font-semibold text-[var(--brand-text)]">
                    WeLingo Business
                  </p>
                  <p className="mt-1 font-medium text-[var(--text-primary)]">
                    {BUSINESS_OFFERING.priceLabel}
                  </p>
                  <p className="mt-0.5 text-[var(--text-secondary)]">
                    Sales inquiry only · No fixed checkout
                  </p>
                </div>
              </div>
              <p className="mt-3 text-xs text-[var(--text-secondary)]">
                Pay As You Go ($0.15/min, $3 min):{" "}
                {PAYG_PACKAGES.map((p) => `${p.minutes}m (${p.priceLabel})`).join(
                  " · "
                )}
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
