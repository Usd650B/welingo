import { z } from "zod";
import { authorizeAdmin } from "../../../../lib/admin-auth";
import {
  BUSINESS_OFFERING,
  PAYG_PACKAGES,
  PAYG_PLAN,
  PERSONAL_PLANS,
} from "../../../../lib/billing";
import {
  getAppSettingsSync,
  loadAppSettings,
  persistAppSettings,
  type AppMode,
} from "../../../../lib/config";
import { validateServerEnv } from "../../../../lib/env";
import { sendLaunchAnnouncement } from "../../../../lib/email-server";
import {
  listBusinessInquiries,
  listEarlyAccessRegistrations,
  updateBusinessInquiryStatus,
} from "../../../../lib/inquiries-server";
import {
  getAvailableOutputLanguages,
  GLOBAL_LANGUAGES,
  isLanguageCode,
  type LanguageCode,
} from "../../../../lib/languages";
import { listAllPaymentsForAdmin } from "../../../../lib/payments-server";
import {
  allocateOrganizationMinutes,
  appendAuditLog,
  createOrganization,
  getTranslationEngineMetricsAsync,
  getUsageAndErrorSummaryAsync,
  inviteOrganizationMember,
  listAuditLogs,
  listOrganizations,
  listUsersForAdmin,
  setUserAccountStatus,
} from "../../../../lib/profile-server";
import { listActiveRoomsMetadataForAdmin } from "../../../../lib/rooms-server";
import { getOpenAIModelsFromEnv } from "../../../../lib/translation-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function fetchWorkerLiveTelemetry(): Promise<{
  reachable: boolean;
  ready: boolean;
  activeRooms: number;
  activeOpenAISessions: number;
}> {
  const workerUrl = process.env.WORKER_URL?.trim();
  if (!workerUrl) {
    return {
      reachable: false,
      ready: false,
      activeRooms: 0,
      activeOpenAISessions: 0,
    };
  }
  try {
    const res = await fetch(new URL("/health", workerUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      return {
        reachable: false,
        ready: false,
        activeRooms: 0,
        activeOpenAISessions: 0,
      };
    }
    const json = (await res.json()) as {
      ready?: boolean;
      activeRooms?: number;
      activeOpenAISessions?: number;
    };
    return {
      reachable: true,
      ready: Boolean(json.ready),
      activeRooms: Number(json.activeRooms ?? 0),
      activeOpenAISessions: Number(json.activeOpenAISessions ?? 0),
    };
  } catch {
    return {
      reachable: false,
      ready: false,
      activeRooms: 0,
      activeOpenAISessions: 0,
    };
  }
}

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const auth = await authorizeAdmin(request);
  if (!auth.authorized) {
    return Response.json(
      { error: "Admin authorization required." },
      { status: 403, headers }
    );
  }

  try {
    const [
      inquiries,
      earlyAccess,
      users,
      organizations,
      paymentData,
      activeConversations,
      auditLogs,
      settings,
      usageSummary,
      engineMetrics,
      workerTelemetry,
    ] = await Promise.all([
      listBusinessInquiries(),
      listEarlyAccessRegistrations(),
      listUsersForAdmin(),
      listOrganizations(),
      listAllPaymentsForAdmin(),
      listActiveRoomsMetadataForAdmin(),
      listAuditLogs(),
      loadAppSettings(true),
      getUsageAndErrorSummaryAsync(),
      getTranslationEngineMetricsAsync(),
      fetchWorkerLiveTelemetry(),
    ]);

    const env = validateServerEnv();
    const configuredModels = getOpenAIModelsFromEnv();

    const confirmedPayments = paymentData.payments.filter(
      (p) => p.status === "confirmed"
    );
    const totalRevenueUsd = Number(
      confirmedPayments.reduce((sum, p) => sum + p.amountUsd, 0).toFixed(2)
    );
    const activeSubscriptions = users.filter(
      (u) => u.planId !== "payg" && u.subscriptionStatus === "active"
    ).length;

    const totalProviderCost = engineMetrics.totalProviderCostUsd;
    const contributionMarginUsd = Number(
      (totalRevenueUsd - totalProviderCost).toFixed(2)
    );
    const contributionMarginPct =
      totalRevenueUsd > 0
        ? Number(((contributionMarginUsd / totalRevenueUsd) * 100).toFixed(1))
        : null;

    const availableOutputs = getAvailableOutputLanguages({
      enabledLanguages: settings.enabledLanguages,
      fallbackEnabled: settings.fallbackEnabled,
      validatedFallbackLanguages: settings.validatedFallbackLanguages,
    }).map((l) => ({
      code: l.code,
      locale: l.locale,
      nativeName: l.nativeName,
      englishName: l.englishName,
      tier: l.outputTier,
    }));

    return Response.json(
      {
        settings,
        launchStage: settings.appMode === "PRELAUNCH" ? "prelaunch" : "live",
        launchDateIso: settings.launchDateIso,
        mode: process.env.WELINGO_MODE === "live" ? "live" : "demo",
        systemHealth: env,
        stats: {
          registeredUsers: users.length,
          earlyAccessCount: earlyAccess.length,
          activeSubscriptions,
          confirmedPaymentsCount: confirmedPayments.length,
          totalRevenueUsd,
          totalBilledSeconds: usageSummary.totalBilledSeconds,
          totalEstimatedProviderCostUsd: usageSummary.totalEstimatedProviderCostUsd,
          dailyProviderCostUsd: usageSummary.dailyProviderCostUsd,
          monthlyProviderCostUsd: usageSummary.monthlyProviderCostUsd,
          activeConversationsCount: activeConversations.length,
        },
        translationEngine: {
          provider: "openai",
          configuredModels,
          worker: workerTelemetry,
          metrics: engineMetrics,
          availableOutputLanguages: availableOutputs,
          totalRegisteredLanguages: GLOBAL_LANGUAGES.length,
          estimatedContributionMarginUsd: contributionMarginUsd,
          estimatedContributionMarginPct: contributionMarginPct,
        },
        users: users.map((u) => ({
          id: u.id,
          displayName: u.displayName,
          email: u.email,
          country: u.country,
          planId: u.planId,
          accountStatus: u.accountStatus,
          walletSeconds: u.walletSeconds,
          isGuest: u.isGuest,
          createdAt: u.createdAt,
        })),
        inquiries,
        earlyAccess,
        organizations,
        payments: paymentData.payments,
        failedPaymentEvents: paymentData.failedEvents,
        activeConversations,
        translationErrors: usageSummary.translationErrors,
        auditLogs,
        pricing: {
          personalPlans: PERSONAL_PLANS,
          payg: PAYG_PLAN,
          paygPackages: PAYG_PACKAGES,
          business: BUSINESS_OFFERING,
          newAccountFreeMinutes: 0,
        },
      },
      { headers }
    );
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not load admin overview.",
      },
      { status: 500, headers }
    );
  }
}

const LanguageCodeSchema = z
  .string()
  .trim()
  .refine(isLanguageCode, "Unsupported language code.");

const DirectionKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}->[a-z]{2,3}$/i, "Use format like en->sw.");

const AdminActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_inquiry_status"),
    id: z.string().min(1).max(80),
    status: z.enum(["new", "contacted", "qualified", "closed"]),
  }),
  z.object({
    action: z.literal("update_settings"),
    appMode: z.enum(["PRELAUNCH", "PRIVATE_BETA", "LIVE", "MAINTENANCE"]).optional(),
    emergencyTranslationShutdown: z.boolean().optional(),
    paygGroupEnabled: z.boolean().optional(),
    globalDailyProviderSpendCapUsd: z.number().min(1).max(100000).optional(),
    globalMonthlyProviderSpendCapUsd: z.number().min(1).max(1000000).optional(),
    maxConversationDurationMinutes: z.number().int().min(10).max(480).optional(),
    maxConcurrentSessions: z.number().int().min(1).max(5000).optional(),
    enabledLanguages: z.array(LanguageCodeSchema).min(1).optional(),
    enabledModels: z.array(z.string().trim().min(2).max(64)).min(1).optional(),
    fallbackEnabled: z.boolean().optional(),
    disabledDirections: z.array(DirectionKeySchema).max(200).optional(),
    validatedFallbackLanguages: z.array(LanguageCodeSchema).max(120).optional(),
  }),
  z.object({
    action: z.literal("update_user_status"),
    userId: z.string().min(1).max(80),
    status: z.enum(["active", "suspended"]),
  }),
  z.object({
    action: z.literal("create_organization"),
    name: z.string().trim().min(2).max(120),
    negotiatedPricingNotes: z.string().trim().max(500).default(""),
    maxGroupParticipants: z.number().int().min(2).max(50).optional(),
    dailySpendLimitSeconds: z.number().int().min(600).max(3600000).optional(),
  }),
  z.object({
    action: z.literal("allocate_org_minutes"),
    organizationId: z.string().min(1).max(80),
    minutes: z.number().int().min(1).max(100000),
    reason: z.string().trim().max(200).default("Negotiated purchase allocation"),
  }),
  z.object({
    action: z.literal("invite_org_member"),
    organizationId: z.string().min(1).max(80),
    email: z.string().trim().email().max(160),
    role: z.enum(["admin", "employee"]).default("employee"),
  }),
  z.object({
    action: z.literal("send_launch_announcement"),
    campaignId: z.string().trim().min(2).max(60),
  }),
]);

export async function PATCH(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const auth = await authorizeAdmin(request);
  if (!auth.authorized) {
    return Response.json(
      { error: "Admin authorization required." },
      { status: 403, headers }
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const normalized = body.action
      ? body
      : { action: "update_inquiry_status", id: body.id, status: body.status };

    const parsed = AdminActionSchema.safeParse(normalized);
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message || "Invalid admin request." },
        { status: 400, headers }
      );
    }

    switch (parsed.data.action) {
      case "update_inquiry_status": {
        const updated = await updateBusinessInquiryStatus(
          parsed.data.id,
          parsed.data.status
        );
        if (!updated) {
          return Response.json({ error: "Inquiry not found." }, { status: 404, headers });
        }
        await appendAuditLog({
          actorEmail: auth.actorEmail,
          action: "inquiry_status_updated",
          targetType: "business_inquiry",
          targetId: parsed.data.id,
          metadata: { status: parsed.data.status },
        });
        return Response.json({ inquiry: updated }, { headers });
      }

      case "update_settings": {
        const patch: Partial<ReturnType<typeof getAppSettingsSync>> = {};
        if (parsed.data.appMode) patch.appMode = parsed.data.appMode as AppMode;
        if (parsed.data.emergencyTranslationShutdown !== undefined) {
          patch.emergencyTranslationShutdown =
            parsed.data.emergencyTranslationShutdown;
        }
        if (parsed.data.paygGroupEnabled !== undefined) {
          patch.paygGroupEnabled = parsed.data.paygGroupEnabled;
        }
        if (parsed.data.globalDailyProviderSpendCapUsd !== undefined) {
          patch.globalDailyProviderSpendCapUsd =
            parsed.data.globalDailyProviderSpendCapUsd;
        }
        if (parsed.data.globalMonthlyProviderSpendCapUsd !== undefined) {
          patch.globalMonthlyProviderSpendCapUsd =
            parsed.data.globalMonthlyProviderSpendCapUsd;
        }
        if (parsed.data.maxConversationDurationMinutes !== undefined) {
          patch.maxConversationDurationMinutes =
            parsed.data.maxConversationDurationMinutes;
        }
        if (parsed.data.maxConcurrentSessions !== undefined) {
          patch.maxConcurrentSessions = parsed.data.maxConcurrentSessions;
        }
        if (parsed.data.enabledLanguages) {
          patch.enabledLanguages = [...new Set(parsed.data.enabledLanguages)] as LanguageCode[];
        }
        if (parsed.data.enabledModels) {
          patch.enabledModels = [...new Set(parsed.data.enabledModels)];
        }
        if (parsed.data.fallbackEnabled !== undefined) {
          patch.fallbackEnabled = parsed.data.fallbackEnabled;
        }
        if (parsed.data.disabledDirections !== undefined) {
          patch.disabledDirections = [
            ...new Set(parsed.data.disabledDirections.map((d) => d.toLowerCase())),
          ];
        }
        if (parsed.data.validatedFallbackLanguages !== undefined) {
          patch.validatedFallbackLanguages = [
            ...new Set(parsed.data.validatedFallbackLanguages),
          ] as LanguageCode[];
        }
        const settings = await persistAppSettings(patch);
        await appendAuditLog({
          actorEmail: auth.actorEmail,
          action: "application_settings_updated",
          targetType: "application_settings",
          targetId: "1",
          metadata: patch,
        });
        return Response.json({ settings }, { headers });
      }

      case "update_user_status": {
        const user = await setUserAccountStatus(
          parsed.data.userId,
          parsed.data.status,
          auth.actorEmail
        );
        return Response.json({ user }, { headers });
      }

      case "create_organization": {
        const org = await createOrganization(parsed.data, auth.actorEmail);
        return Response.json({ organization: org }, { status: 201, headers });
      }

      case "allocate_org_minutes": {
        const org = await allocateOrganizationMinutes(
          parsed.data.organizationId,
          parsed.data.minutes,
          parsed.data.reason,
          auth.actorEmail
        );
        return Response.json({ organization: org }, { headers });
      }

      case "invite_org_member": {
        const org = await inviteOrganizationMember(
          parsed.data.organizationId,
          parsed.data.email,
          parsed.data.role,
          auth.actorEmail
        );
        return Response.json({ organization: org }, { headers });
      }

      case "send_launch_announcement": {
        const users = await listUsersForAdmin();
        let sentCount = 0;
        let skippedCount = 0;
        for (const u of users) {
          if (!u.email) continue;
          const res = await sendLaunchAnnouncement({
            campaignId: parsed.data.campaignId,
            email: u.email,
            fullName: u.displayName,
            marketingConsent: u.marketingEmails,
            unsubscribed: !u.marketingEmails,
          });
          if (res.sent) sentCount++;
          else skippedCount++;
        }
        await appendAuditLog({
          actorEmail: auth.actorEmail,
          action: "launch_announcement_triggered",
          targetType: "campaign",
          targetId: parsed.data.campaignId,
          metadata: { sentCount, skippedCount },
        });
        return Response.json({ sentCount, skippedCount }, { headers });
      }
    }
  } catch (err) {
    return Response.json(
      {
        error: err instanceof Error ? err.message : "Admin action failed.",
      },
      { status: 400, headers }
    );
  }
}
