import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  calculateBillableSeconds,
  getPlan,
  INITIAL_WALLET_SECONDS,
  isPlanId,
  LOW_BALANCE_WARNING_SECONDS,
  type PersonalPlanId,
  type PlanId,
} from "./billing";
import { getAppSettingsSync, loadAppSettings } from "./config";
import { isLanguageCode, type LanguageCode, type VoiceStyle } from "./languages";
import {
  sendLowBalanceNotification,
  sendSubscriptionNotification,
} from "./email-server";

export type AccountStatus = "active" | "suspended" | "deleted";
export type SubscriptionStatus = "none" | "active" | "cancelled";

export type UserProfile = {
  id: string;
  displayName: string;
  firstName: string;
  email: string | null;
  avatarUrl: string | null;
  country: string | null;
  accountStatus: AccountStatus;
  createdAt: string;
  preferredLanguage: LanguageCode | null;
  voiceStyle: VoiceStyle;
  notificationsEnabled: boolean;
  lowBalanceAlerts: boolean;
  paymentReceipts: boolean;
  marketingEmails: boolean;
  isGuest: boolean;
  planId: PlanId;
  subscriptionStatus: SubscriptionStatus;
  walletSeconds: number;
  reservedSeconds: number;
  availableSeconds: number;
  companyWalletId: string | null;
  dailySpendLimitSeconds: number;
  maxGroupParticipants: number;
};

export type WalletTransaction = {
  id: string;
  kind:
    | "subscription_credit"
    | "payg_purchase"
    | "usage_debit"
    | "adjustment"
    | "business_allocation";
  amountUsd: number;
  secondsDelta: number;
  balanceAfterSeconds: number;
  description: string;
  idempotencyKey?: string;
  createdAt: string;
};

export type OrganizationRecord = {
  id: string;
  name: string;
  negotiatedPricingNotes: string;
  brandedQrSlug: string | null;
  maxGroupParticipants: number;
  dailySpendLimitSeconds: number;
  monthlySpendLimitSeconds: number;
  walletSeconds: number;
  status: "active" | "paused" | "closed";
  members: { email: string; role: "owner" | "admin" | "employee"; status: string }[];
  createdAt: string;
};

export type AuditLogRecord = {
  id: string;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type TranslationErrorRecord = {
  id: string;
  roomId: string;
  code: string;
  message: string;
  createdAt: string;
};

export type ResolvedIdentity = {
  id: string;
  cookie?: string;
  sessionHash?: string;
  isGuest: boolean;
  authenticated: boolean;
};

type LocalProfileRecord = {
  id: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  country: string | null;
  accountStatus: AccountStatus;
  createdAt: string;
  preferredLanguage: LanguageCode | null;
  voiceStyle: VoiceStyle;
  notificationsEnabled: boolean;
  lowBalanceAlerts: boolean;
  paymentReceipts: boolean;
  marketingEmails: boolean;
  isGuest: boolean;
  planId: PlanId;
  subscriptionStatus: SubscriptionStatus;
  walletSeconds: number;
  reservedSeconds: number;
  companyWalletId: string | null;
  dailySpendLimitSeconds: number;
  dailySpentDate: string;
  dailySpentSeconds: number;
};

type LocalReservation = {
  key: string;
  payerUserId: string;
  roomId: string;
  turnId: string;
  listenerUserId: string;
  reservedSeconds: number;
  expiresAt: number;
};

type LocalUsageMetric = {
  roomId: string;
  payerUserId: string;
  activeSpeechSeconds?: number;
  sourceLanguage: string;
  targetLanguage: string;
  modelUsed: string;
  providerAudioSeconds: number;
  billedSeconds: number;
  estimatedProviderCostUsd: number;
  firstAudioLatencyMs: number | null;
  reconnected: boolean;
  date: string;
  month: string;
  createdAt: string;
};

export type TranslationEngineMetrics = {
  totalSessions: number;
  totalCustomerSeconds: number;
  totalProviderAudioSeconds: number;
  totalProviderCostUsd: number;
  dailyProviderCostUsd: number;
  monthlyProviderCostUsd: number;
  avgFirstAudioLatencyMs: number | null;
  p50FirstAudioLatencyMs: number | null;
  p95FirstAudioLatencyMs: number | null;
  reconnectionRatePct: number;
  failedTranslationsCount: number;
  byModel: {
    model: string;
    sessions: number;
    customerSeconds: number;
    providerAudioSeconds: number;
    estimatedCostUsd: number;
    avgLatencyMs: number | null;
  }[];
  byDirection: {
    direction: string;
    source: string;
    target: string;
    sessions: number;
    customerSeconds: number;
    estimatedCostUsd: number;
    avgLatencyMs: number | null;
  }[];
  topLanguages: {
    language: string;
    sessions: number;
    customerSeconds: number;
  }[];
};

type LocalAuthStore = {
  sessions: Map<string, { id: string; until: number; isGuest: boolean }>;
  profiles: Map<string, LocalProfileRecord>;
  transactions: Map<string, WalletTransaction[]>;
  usedIdempotencyKeys: Set<string>;
  reservations: Map<string, LocalReservation>;
  organizations: Map<string, OrganizationRecord>;
  auditLogs: AuditLogRecord[];
  usageMetrics: LocalUsageMetric[];
  translationErrors: TranslationErrorRecord[];
};

const scope = globalThis as typeof globalThis & { welAuthV2?: LocalAuthStore };
const localAuth: LocalAuthStore = (scope.welAuthV2 ??= {
  sessions: new Map(),
  profiles: new Map(),
  transactions: new Map(),
  usedIdempotencyKeys: new Set(),
  reservations: new Map(),
  organizations: new Map(),
  auditLogs: [],
  usageMetrics: [],
  translationErrors: [],
});

const DAY_MS = 86_400_000;
const SESSION_TTL_MS = 30 * DAY_MS;
const DEFAULT_DAILY_SPEND_LIMIT_SECONDS = 36_000;
/** Official OpenAI `gpt-realtime-translate` audio duration rate ($0.034/min ≈ $0.000567/sec). */
const ESTIMATED_PROVIDER_COST_PER_SECOND_USD = 0.034 / 60;

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const rand = (n: number) => randomBytes(n).toString("base64url");
const todayUtc = () => new Date().toISOString().slice(0, 10);
const monthUtc = () => new Date().toISOString().slice(0, 7);

export function extractFirstName(displayName: string): string {
  const clean = displayName.trim();
  if (!clean) return "";
  return clean.split(/\s+/)[0] ?? "";
}

function supabaseEnv() {
  return {
    db: process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, ""),
    role: process.env.SUPABASE_SERVICE_ROLE_KEY,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    live: process.env.WELINGO_MODE === "live",
  };
}

export function hasSupabaseServer(): boolean {
  const { db, role, anon } = supabaseEnv();
  return Boolean(db && role && anon);
}

async function sbRest(
  path: string,
  method = "GET",
  body?: unknown,
  prefer = "return=representation"
) {
  const { db, role } = supabaseEnv();
  const res = await fetch(`${db}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: role!,
      Authorization: `Bearer ${role!}`,
      "Content-Type": "application/json",
      Prefer: prefer,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Storage request failed (${res.status}).`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

export function buildSessionCookie(
  reqUrl: string,
  token: string,
  clear = false
): string {
  const secure = new URL(reqUrl).protocol === "https:" ? "; Secure" : "";
  if (clear) {
    return `wl_guest=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
  return `wl_guest=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000
  )}${secure}`;
}

function readCookieToken(req: Request): string | undefined {
  return req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((x) => x.startsWith("wl_guest="))
    ?.slice(9);
}

/**
 * Pure session-token verification used by Server Components via `lib/server-session.ts`.
 */
export async function getProfileBySessionToken(
  token: string | undefined
): Promise<UserProfile | null> {
  if (!token) return null;

  const sessionHash = hash(token);
  const now = Date.now();

  if (hasSupabaseServer()) {
    try {
      const rows = await sbRest(
        `guest_sessions?select=user_id&session_hash=eq.${sessionHash}&expires_at=gt.${encodeURIComponent(
          new Date(now).toISOString()
        )}`
      );
      if (!rows[0]?.user_id) return null;
      const profile = await getUserProfile(String(rows[0].user_id));
      if (profile.accountStatus !== "active") return null;
      return profile;
    } catch {
      return null;
    }
  }

  const sess = localAuth.sessions.get(sessionHash);
  if (!sess || sess.until <= now) return null;
  const profile = await getUserProfile(sess.id);
  if (profile.accountStatus !== "active") return null;
  return profile;
}

export async function createBoundSessionCookie(
  reqUrl: string,
  user: {
    id: string;
    accessToken: string;
    refreshToken: string;
    expiresAtMs: number;
    displayName?: string;
    email?: string | null;
    avatarUrl?: string | null;
    country?: string | null;
    isGuest?: boolean;
  }
): Promise<string> {
  const secret = rand(32);
  const sessionHash = hash(secret);

  if (hasSupabaseServer()) {
    await sbRest("guest_sessions", "POST", {
      user_id: user.id,
      session_hash: sessionHash,
      access_token: user.accessToken,
      refresh_token: user.refreshToken,
      token_expiry: user.expiresAtMs,
      expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    });
    // Upsert identity fields without overwriting an existing display name,
    // country, account status (suspensions must survive re-login) or balance.
    // The auth.users trigger usually creates the row first, so this must merge.
    const existing = await sbRest(
      `profiles?select=display_name,avatar_url&id=eq.${user.id}`
    ).catch(() => []);
    const profileRow: Record<string, unknown> = {
      id: user.id,
      display_name: existing[0]?.display_name || user.displayName || null,
      email: user.email ?? null,
      avatar_url: user.avatarUrl ?? existing[0]?.avatar_url ?? null,
      is_guest: Boolean(user.isGuest),
      last_login_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (user.country) profileRow.country = user.country;
    await sbRest(
      "profiles?on_conflict=id",
      "POST",
      profileRow,
      "resolution=merge-duplicates,return=minimal"
    );
    await sbRest(
      "wallets?on_conflict=user_id",
      "POST",
      {
        owner_type: "user",
        user_id: user.id,
        balance_seconds: INITIAL_WALLET_SECONDS,
        reserved_seconds: 0,
      },
      "resolution=ignore-duplicates,return=minimal"
    ).catch(() => {});
    // Activate any pending WeLingo Business organization invites for this email
    if (user.email) {
      await sbRest(
        `organization_members?invited_email=eq.${encodeURIComponent(
          user.email.trim().toLowerCase()
        )}&status=eq.invited`,
        "PATCH",
        {
          user_id: user.id,
          status: "active",
          updated_at: new Date().toISOString(),
        },
        "return=minimal"
      ).catch(() => {});
    }
  } else {
    localAuth.sessions.set(sessionHash, {
      id: user.id,
      until: Date.now() + SESSION_TTL_MS,
      isGuest: Boolean(user.isGuest),
    });
    const existing = localAuth.profiles.get(user.id);
    localAuth.profiles.set(user.id, {
      id: user.id,
      displayName: existing?.displayName || user.displayName || "",
      email: user.email ?? existing?.email ?? null,
      avatarUrl: user.avatarUrl ?? existing?.avatarUrl ?? null,
      country: user.country ?? existing?.country ?? null,
      accountStatus: existing?.accountStatus ?? "active",
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      preferredLanguage: existing?.preferredLanguage ?? null,
      voiceStyle: existing?.voiceStyle ?? "natural",
      notificationsEnabled: existing?.notificationsEnabled ?? true,
      lowBalanceAlerts: existing?.lowBalanceAlerts ?? true,
      paymentReceipts: existing?.paymentReceipts ?? true,
      marketingEmails: existing?.marketingEmails ?? false,
      isGuest: Boolean(user.isGuest),
      planId: existing?.planId ?? "payg",
      subscriptionStatus: existing?.subscriptionStatus ?? "none",
      walletSeconds: existing?.walletSeconds ?? INITIAL_WALLET_SECONDS,
      reservedSeconds: existing?.reservedSeconds ?? 0,
      companyWalletId: existing?.companyWalletId ?? null,
      dailySpendLimitSeconds:
        existing?.dailySpendLimitSeconds ?? DEFAULT_DAILY_SPEND_LIMIT_SECONDS,
      dailySpentDate: existing?.dailySpentDate ?? todayUtc(),
      dailySpentSeconds: existing?.dailySpentSeconds ?? 0,
    });
  }

  return buildSessionCookie(reqUrl, secret);
}

/** Returns the stored account status, or null when the profile does not exist yet. */
export async function getAccountStatus(
  userId: string
): Promise<AccountStatus | null> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      `profiles?select=account_status&id=eq.${encodeURIComponent(userId)}`
    ).catch(() => []);
    const status = rows[0]?.account_status;
    return status === "active" || status === "suspended" || status === "deleted"
      ? status
      : null;
  }
  return localAuth.profiles.get(userId)?.accountStatus ?? null;
}

/**
 * Resolves the caller's verified identity from the HttpOnly session cookie.
 * - Automatically refreshes expiring Supabase OAuth tokens in the background.
 * - Pass `allowGuestFallback: false` on strictly authenticated private routes
 *   when Supabase Auth is configured so unauthenticated users are rejected (401).
 */
export async function resolveIdentity(
  req: Request,
  options?: { allowGuestFallback?: boolean }
): Promise<ResolvedIdentity> {
  const allowGuest = options?.allowGuestFallback !== false;
  const now = Date.now();
  const token = readCookieToken(req);

  if (hasSupabaseServer()) {
    const { db, anon } = supabaseEnv();
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      const sessionHash = hash(token);
      const rows = await sbRest(
        `guest_sessions?select=user_id,refresh_token,token_expiry&session_hash=eq.${sessionHash}&expires_at=gt.${encodeURIComponent(
          new Date(now).toISOString()
        )}`
      );
      if (rows[0]) {
        // Automatic Supabase token refresh if expiring within 60 seconds
        if (
          rows[0].refresh_token &&
          Number(rows[0].token_expiry ?? 0) <= now + 60_000
        ) {
          const refreshRes = await fetch(
            `${db}/auth/v1/token?grant_type=refresh_token`,
            {
              method: "POST",
              headers: { apikey: anon!, "Content-Type": "application/json" },
              body: JSON.stringify({ refresh_token: rows[0].refresh_token }),
              cache: "no-store",
              signal: AbortSignal.timeout(8000),
            }
          ).catch(() => null);
          if (refreshRes?.ok) {
            const refreshed = await refreshRes.json().catch(() => null);
            if (refreshed?.access_token) {
              await sbRest(
                `guest_sessions?session_hash=eq.${sessionHash}`,
                "PATCH",
                {
                  access_token: refreshed.access_token,
                  refresh_token: refreshed.refresh_token,
                  token_expiry: refreshed.expires_at * 1000,
                  updated_at: new Date().toISOString(),
                }
              ).catch(() => {});
            }
          }
        }

        const profileRows = await sbRest(
          `profiles?select=is_guest,account_status&id=eq.${rows[0].user_id}`
        );
        if (profileRows[0]?.account_status === "suspended") {
          throw new Error("This account has been suspended.");
        }
        const isGuest = profileRows[0]?.is_guest !== false;
        return {
          id: rows[0].user_id,
          sessionHash,
          isGuest,
          authenticated: !isGuest,
        };
      }
    }

    if (!allowGuest) {
      throw new Error("Authentication required. Please sign in with Google.");
    }

    // Temporary guest identity for QR invitation joining
    const res = await fetch(`${db}/auth/v1/signup`, {
      method: "POST",
      headers: { apikey: anon!, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(
        "Guest sign-in unavailable. Enable Anonymous Sign-Ins in Supabase Auth."
      );
    }
    const data = await res.json();
    const id = data.user?.id;
    if (typeof id !== "string") throw new Error("Guest session creation failed.");
    const secret = rand(32);
    const sessionHash = hash(secret);
    await sbRest("guest_sessions", "POST", {
      user_id: id,
      session_hash: sessionHash,
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      token_expiry: data.expires_at * 1000,
      expires_at: new Date(now + SESSION_TTL_MS).toISOString(),
    });
    return {
      id,
      cookie: buildSessionCookie(req.url, secret),
      sessionHash,
      isGuest: true,
      authenticated: false,
    };
  }

  // Local non-Supabase dev/test store
  for (const [k, s] of localAuth.sessions) {
    if (s.until <= now) localAuth.sessions.delete(k);
  }
  if (token) {
    const existing = localAuth.sessions.get(hash(token));
    if (existing) {
      const rec = ensureLocalProfile(existing.id);
      if (rec.accountStatus === "suspended") {
        throw new Error("This account has been suspended.");
      }
      return {
        id: existing.id,
        sessionHash: hash(token),
        isGuest: rec.isGuest,
        authenticated: !rec.isGuest,
      };
    }
  }
  if (!allowGuest) {
    throw new Error("Authentication required.");
  }
  const secret = rand(32);
  const id = randomUUID();
  const sessionHash = hash(secret);
  localAuth.sessions.set(sessionHash, {
    id,
    until: now + SESSION_TTL_MS,
    isGuest: true,
  });
  ensureLocalProfile(id);
  return {
    id,
    cookie: buildSessionCookie(req.url, secret),
    sessionHash,
    isGuest: true,
    authenticated: false,
  };
}

function ensureLocalProfile(id: string): LocalProfileRecord {
  let rec = localAuth.profiles.get(id);
  if (!rec) {
    rec = {
      id,
      displayName: "",
      email: null,
      avatarUrl: null,
      country: null,
      accountStatus: "active",
      createdAt: new Date().toISOString(),
      preferredLanguage: null,
      voiceStyle: "natural",
      notificationsEnabled: true,
      lowBalanceAlerts: true,
      paymentReceipts: true,
      marketingEmails: false,
      isGuest: true,
      planId: "payg",
      subscriptionStatus: "none",
      walletSeconds: INITIAL_WALLET_SECONDS,
      reservedSeconds: 0,
      companyWalletId: null,
      dailySpendLimitSeconds: DEFAULT_DAILY_SPEND_LIMIT_SECONDS,
      dailySpentDate: todayUtc(),
      dailySpentSeconds: 0,
    };
    localAuth.profiles.set(id, rec);
  }
  return rec;
}

function toPublicProfile(rec: LocalProfileRecord): UserProfile {
  const settings = getAppSettingsSync();
  const plan = getPlan(rec.planId);
  const effectiveGroupCap =
    rec.planId === "payg"
      ? settings.paygGroupEnabled
        ? 4
        : 2
      : plan.maxGroupParticipants;
  const walletSeconds = Math.max(0, rec.walletSeconds);
  const reservedSeconds = Math.max(0, Math.min(rec.reservedSeconds, walletSeconds));

  return {
    id: rec.id,
    displayName: rec.displayName,
    firstName: extractFirstName(rec.displayName),
    email: rec.email,
    avatarUrl: rec.avatarUrl,
    country: rec.country,
    accountStatus: rec.accountStatus,
    createdAt: rec.createdAt,
    preferredLanguage: rec.preferredLanguage,
    voiceStyle: rec.voiceStyle,
    notificationsEnabled: rec.notificationsEnabled,
    lowBalanceAlerts: rec.lowBalanceAlerts,
    paymentReceipts: rec.paymentReceipts,
    marketingEmails: rec.marketingEmails,
    isGuest: rec.isGuest,
    planId: rec.planId,
    subscriptionStatus: rec.subscriptionStatus,
    walletSeconds,
    reservedSeconds,
    availableSeconds: Math.max(0, walletSeconds - reservedSeconds),
    companyWalletId: rec.companyWalletId,
    dailySpendLimitSeconds: rec.dailySpendLimitSeconds,
    maxGroupParticipants: effectiveGroupCap,
  };
}

export async function getUserProfile(userId: string): Promise<UserProfile> {
  const settings = getAppSettingsSync();

  if (hasSupabaseServer()) {
    const rows = await sbRest(`profiles?id=eq.${userId}`);
    let row = rows[0];
    if (!row) {
      const created = await sbRest("profiles", "POST", {
        id: userId,
        is_guest: true,
        plan_id: "payg",
        wallet_seconds: INITIAL_WALLET_SECONDS,
        account_status: "active",
      });
      row = created[0];
    }
    const walletRows = await sbRest(`wallets?user_id=eq.${userId}`).catch(
      () => []
    );
    const notifRows = await sbRest(
      `notification_preferences?user_id=eq.${userId}`
    ).catch(() => []);

    const planId: PlanId = isPlanId(row?.plan_id) ? row.plan_id : "payg";
    const plan = getPlan(planId);
    const walletSeconds = Math.max(
      0,
      Number(walletRows[0]?.balance_seconds ?? row?.wallet_seconds ?? 0)
    );
    const reservedSeconds = Math.max(
      0,
      Math.min(Number(walletRows[0]?.reserved_seconds ?? 0), walletSeconds)
    );
    const effectiveGroupCap =
      planId === "payg"
        ? settings.paygGroupEnabled
          ? 4
          : 2
        : plan.maxGroupParticipants;

    return {
      id: userId,
      displayName: row?.display_name ?? "",
      firstName: extractFirstName(row?.display_name ?? ""),
      email: row?.email ?? null,
      avatarUrl: row?.avatar_url ?? null,
      country: row?.country ?? null,
      accountStatus: (row?.account_status as AccountStatus) || "active",
      createdAt: String(row?.created_at ?? new Date().toISOString()),
      preferredLanguage: isLanguageCode(row?.preferred_language)
        ? row.preferred_language
        : null,
      voiceStyle:
        row?.voice_style === "warm" || row?.voice_style === "clear"
          ? row.voice_style
          : "natural",
      notificationsEnabled: row?.notifications_enabled !== false,
      lowBalanceAlerts: notifRows[0]?.low_balance_alerts !== false,
      paymentReceipts: notifRows[0]?.payment_receipts !== false,
      marketingEmails: Boolean(notifRows[0]?.marketing_emails),
      isGuest: row?.is_guest !== false,
      planId,
      subscriptionStatus: planId === "payg" ? "none" : "active",
      walletSeconds,
      reservedSeconds,
      availableSeconds: Math.max(0, walletSeconds - reservedSeconds),
      companyWalletId: row?.company_wallet_id ?? null,
      dailySpendLimitSeconds: Number(
        row?.daily_spend_limit_seconds ?? DEFAULT_DAILY_SPEND_LIMIT_SECONDS
      ),
      maxGroupParticipants: effectiveGroupCap,
    };
  }

  return toPublicProfile(ensureLocalProfile(userId));
}

export async function updateUserProfile(
  userId: string,
  patch: {
    displayName?: string;
    email?: string;
    country?: string;
    preferredLanguage?: LanguageCode;
    voiceStyle?: VoiceStyle;
    notificationsEnabled?: boolean;
    lowBalanceAlerts?: boolean;
    paymentReceipts?: boolean;
    marketingEmails?: boolean;
    markRegistered?: boolean;
  }
): Promise<UserProfile> {
  if (hasSupabaseServer()) {
    await getUserProfile(userId);
    const updateBody: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.displayName !== undefined) {
      updateBody.display_name = patch.displayName.trim().slice(0, 48);
    }
    if (patch.email !== undefined) {
      updateBody.email = patch.email.trim().toLowerCase().slice(0, 160);
    }
    if (patch.country !== undefined) {
      updateBody.country = patch.country.trim().slice(0, 80);
    }
    if (patch.preferredLanguage !== undefined) {
      updateBody.preferred_language = patch.preferredLanguage;
    }
    if (patch.voiceStyle !== undefined) {
      updateBody.voice_style = patch.voiceStyle;
    }
    if (patch.notificationsEnabled !== undefined) {
      updateBody.notifications_enabled = patch.notificationsEnabled;
    }
    if (patch.markRegistered) {
      updateBody.is_guest = false;
    }
    await sbRest(`profiles?id=eq.${userId}`, "PATCH", updateBody);

    if (
      patch.lowBalanceAlerts !== undefined ||
      patch.paymentReceipts !== undefined ||
      patch.marketingEmails !== undefined
    ) {
      await sbRest("notification_preferences?on_conflict=user_id", "POST", {
        user_id: userId,
        ...(patch.lowBalanceAlerts !== undefined
          ? { low_balance_alerts: patch.lowBalanceAlerts }
          : {}),
        ...(patch.paymentReceipts !== undefined
          ? { payment_receipts: patch.paymentReceipts }
          : {}),
        ...(patch.marketingEmails !== undefined
          ? {
              marketing_emails: patch.marketingEmails,
              unsubscribed_at: patch.marketingEmails
                ? null
                : new Date().toISOString(),
            }
          : {}),
        updated_at: new Date().toISOString(),
      }).catch(() => {});
    }

    return getUserProfile(userId);
  }

  const rec = ensureLocalProfile(userId);
  if (patch.displayName !== undefined) {
    rec.displayName = patch.displayName.trim().slice(0, 48);
  }
  if (patch.email !== undefined) {
    rec.email = patch.email.trim().toLowerCase().slice(0, 160);
  }
  if (patch.country !== undefined) {
    rec.country = patch.country.trim().slice(0, 80);
  }
  if (patch.preferredLanguage !== undefined) {
    rec.preferredLanguage = patch.preferredLanguage;
  }
  if (patch.voiceStyle !== undefined) {
    rec.voiceStyle = patch.voiceStyle;
  }
  if (patch.notificationsEnabled !== undefined) {
    rec.notificationsEnabled = patch.notificationsEnabled;
  }
  if (patch.lowBalanceAlerts !== undefined) {
    rec.lowBalanceAlerts = patch.lowBalanceAlerts;
  }
  if (patch.paymentReceipts !== undefined) {
    rec.paymentReceipts = patch.paymentReceipts;
  }
  if (patch.marketingEmails !== undefined) {
    rec.marketingEmails = patch.marketingEmails;
  }
  if (patch.markRegistered) {
    rec.isGuest = false;
  }
  return toPublicProfile(rec);
}

/**
 * Deletes personal identity & sessions while retaining immutable financial
 * ledger / payment records where legally required (Section 20).
 */
export async function deleteUserAccount(userId: string, sessionHash?: string) {
  if (hasSupabaseServer()) {
    // Revoke ALL active sessions for this user across all devices
    await sbRest(
      `guest_sessions?user_id=eq.${encodeURIComponent(userId)}`,
      "DELETE",
      undefined,
      "return=minimal"
    ).catch(() => {});
    if (sessionHash) {
      await sbRest(
        `guest_sessions?session_hash=eq.${sessionHash}`,
        "DELETE",
        undefined,
        "return=minimal"
      ).catch(() => {});
    }
    await sbRest(`profiles?id=eq.${userId}`, "PATCH", {
      display_name: "Deleted User",
      email: null,
      avatar_url: null,
      country: null,
      account_status: "deleted",
      updated_at: new Date().toISOString(),
    }).catch(() => {});
    // Disable credentials in Supabase Auth so deleted accounts cannot sign back in
    const { db, role } = supabaseEnv();
    if (db && role) {
      await fetch(`${db}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: "PUT",
        headers: {
          apikey: role,
          Authorization: `Bearer ${role}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ban_duration: "876000h" }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
    }
    return;
  }
  if (sessionHash) localAuth.sessions.delete(sessionHash);
  for (const [k, s] of localAuth.sessions) {
    if (s.id === userId) localAuth.sessions.delete(k);
  }
  const rec = localAuth.profiles.get(userId);
  if (rec) {
    rec.displayName = "Deleted User";
    rec.email = null;
    rec.avatarUrl = null;
    rec.country = null;
    rec.accountStatus = "deleted";
  }
}

export async function signOutSession(sessionHash?: string) {
  if (!sessionHash) return;
  if (hasSupabaseServer()) {
    await sbRest(
      `guest_sessions?session_hash=eq.${sessionHash}`,
      "DELETE"
    ).catch(() => {});
    return;
  }
  localAuth.sessions.delete(sessionHash);
}

export async function getWalletTransactions(
  userId: string
): Promise<WalletTransaction[]> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      `wallet_transactions?user_id=eq.${userId}&order=created_at.desc&limit=25`
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      kind: r.kind as WalletTransaction["kind"],
      amountUsd: Number(r.amount_usd ?? 0),
      secondsDelta: Number(r.seconds_delta ?? 0),
      balanceAfterSeconds: Number(r.balance_after_seconds ?? 0),
      description: String(r.description ?? ""),
      createdAt: String(r.created_at ?? new Date().toISOString()),
    }));
  }
  return localAuth.transactions.get(userId) ?? [];
}

/**
 * Trusted server-only wallet crediting triggered EXCLUSIVELY by verified payment webhooks.
 */
export async function creditWalletFromVerifiedPayment(input: {
  paymentId: string;
  userId: string;
  providerTransactionId: string;
  kind: "payg_minutes" | "subscription_initial" | "subscription_renewal";
  planId: PersonalPlanId | null;
  amountUsd: number;
  minutesToCredit: number;
  idempotencyKey: string;
}): Promise<{ credited: boolean; balanceSeconds: number; secondsAdded: number }> {
  const seconds = Math.max(0, Math.floor(input.minutesToCredit) * 60);

  if (hasSupabaseServer()) {
    await getUserProfile(input.userId);
    const rows = await sbRest("rpc/confirm_payment_and_credit_wallet", "POST", {
      p_payment_id: input.paymentId,
      p_provider_tx_id: input.providerTransactionId,
      p_idempotency_key: input.idempotencyKey,
    });
    const first = Array.isArray(rows) ? rows[0] : rows;
    return {
      credited: Boolean(first?.credited),
      balanceSeconds: Number(first?.balance_seconds ?? 0),
      secondsAdded: Number(first?.seconds_added ?? 0),
    };
  }

  if (localAuth.usedIdempotencyKeys.has(input.idempotencyKey)) {
    const rec = ensureLocalProfile(input.userId);
    return { credited: false, balanceSeconds: rec.walletSeconds, secondsAdded: 0 };
  }

  const rec = ensureLocalProfile(input.userId);
  rec.walletSeconds += seconds;
  if (input.planId && input.planId !== "payg") {
    rec.planId = input.planId;
    rec.subscriptionStatus = "active";
  }
  localAuth.usedIdempotencyKeys.add(input.idempotencyKey);

  const description =
    input.kind === "payg_minutes"
      ? `Pay As You Go (${input.minutesToCredit} min)`
      : `${getPlan(input.planId).name} plan (${input.minutesToCredit} min/month)`;

  const list = localAuth.transactions.get(input.userId) ?? [];
  list.unshift({
    id: randomUUID(),
    kind: input.kind === "payg_minutes" ? "payg_purchase" : "subscription_credit",
    amountUsd: input.amountUsd,
    secondsDelta: seconds,
    balanceAfterSeconds: rec.walletSeconds,
    description,
    idempotencyKey: input.idempotencyKey,
    createdAt: new Date().toISOString(),
  });
  localAuth.transactions.set(input.userId, list.slice(0, 30));

  return {
    credited: true,
    balanceSeconds: rec.walletSeconds,
    secondsAdded: seconds,
  };
}

export async function cancelUserSubscription(userId: string): Promise<UserProfile> {
  const before = await getUserProfile(userId);
  if (hasSupabaseServer()) {
    // Cancel active external provider subscription if present
    const subRows = await sbRest(
      `subscriptions?select=provider,external_subscription_id&user_id=eq.${encodeURIComponent(
        userId
      )}&limit=1`
    ).catch(() => []);
    const extId = subRows[0]?.external_subscription_id
      ? String(subRows[0].external_subscription_id)
      : "";
    const subProvider = subRows[0]?.provider ? String(subRows[0].provider) : "";
    if (
      subProvider === "stripe" &&
      extId.startsWith("sub_") &&
      process.env.STRIPE_SECRET_KEY
    ) {
      await fetch(
        `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(extId)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        }
      ).catch(() => {});
    }

    await sbRest(`profiles?id=eq.${userId}`, "PATCH", {
      plan_id: "payg",
      updated_at: new Date().toISOString(),
    });
    await sbRest(`subscriptions?user_id=eq.${userId}`, "PATCH", {
      status: "cancelled",
      updated_at: new Date().toISOString(),
    }).catch(() => {});
  } else {
    const rec = ensureLocalProfile(userId);
    rec.planId = "payg";
    rec.subscriptionStatus = "cancelled";
  }

  if (before.email && before.planId !== "payg") {
    await sendSubscriptionNotification({
      eventId: `${userId}:${Date.now()}`,
      email: before.email,
      fullName: before.displayName,
      planName: getPlan(before.planId).name,
      action: "cancelled",
    }).catch(() => {});
  }

  return getUserProfile(userId);
}

function getGlobalProviderSpend(): { dailyUsd: number; monthlyUsd: number } {
  const d = todayUtc();
  const m = monthUtc();
  let dailyUsd = 0;
  let monthlyUsd = 0;
  for (const row of localAuth.usageMetrics) {
    if (row.date === d) dailyUsd += row.estimatedProviderCostUsd;
    if (row.month === m) monthlyUsd += row.estimatedProviderCostUsd;
  }
  return { dailyUsd, monthlyUsd };
}

/**
 * Atomic pre-flight reservation preventing concurrent overspending & enforcing
 * emergency kill switch and global daily/monthly provider spend caps (Sections 14 & 21).
 */
export async function reserveTranslationSeconds(input: {
  payerUserId: string;
  roomId: string;
  turnId: string;
  listenerUserId: string;
  reserveSeconds?: number;
}): Promise<{
  allowed: boolean;
  reservedSeconds: number;
  availableSeconds: number;
  reason?: string;
}> {
  const settings = await loadAppSettings();
  if (settings.emergencyTranslationShutdown) {
    return {
      allowed: false,
      reservedSeconds: 0,
      availableSeconds: 0,
      reason: "Translation is temporarily paused by system administrators.",
    };
  }

  const want = Math.max(1, Math.min(180, Math.floor(input.reserveSeconds ?? 30)));

  if (hasSupabaseServer()) {
    const rows = await sbRest("rpc/reserve_translation_seconds_v1", "POST", {
      p_payer_user_id: input.payerUserId,
      p_room_id: input.roomId,
      p_turn_id: input.turnId,
      p_listener_user_id: input.listenerUserId,
      p_reserve_seconds: want,
    });
    const first = Array.isArray(rows) ? rows[0] : rows;
    return {
      allowed: Boolean(first?.allowed),
      reservedSeconds: Math.max(0, Number(first?.reserved_seconds ?? 0)),
      availableSeconds: Math.max(0, Number(first?.available_seconds ?? 0)),
      ...(first?.reason ? { reason: String(first.reason) } : {}),
    };
  }

  const spend = getGlobalProviderSpend();
  if (
    spend.dailyUsd >= settings.globalDailyProviderSpendCapUsd ||
    spend.monthlyUsd >= settings.globalMonthlyProviderSpendCapUsd
  ) {
    return {
      allowed: false,
      reservedSeconds: 0,
      availableSeconds: 0,
      reason: "Translation temporarily unavailable due to system spend protection.",
    };
  }

  const rec = ensureLocalProfile(input.payerUserId);
  const available = Math.max(0, rec.walletSeconds - rec.reservedSeconds);
  if (available <= 0) {
    return {
      allowed: false,
      reservedSeconds: 0,
      availableSeconds: 0,
      reason: "Insufficient translation minutes.",
    };
  }

  const key = `${input.payerUserId}:${input.turnId}:${input.listenerUserId}`;
  if (localAuth.reservations.has(key)) {
    const existing = localAuth.reservations.get(key)!;
    return {
      allowed: true,
      reservedSeconds: existing.reservedSeconds,
      availableSeconds: Math.max(0, rec.walletSeconds - rec.reservedSeconds),
    };
  }

  const reserved = Math.min(want, available);
  rec.reservedSeconds += reserved;
  localAuth.reservations.set(key, {
    key,
    payerUserId: input.payerUserId,
    roomId: input.roomId,
    turnId: input.turnId,
    listenerUserId: input.listenerUserId,
    reservedSeconds: reserved,
    expiresAt: Date.now() + 5 * 60_000,
  });

  return {
    allowed: true,
    reservedSeconds: reserved,
    availableSeconds: Math.max(0, rec.walletSeconds - rec.reservedSeconds),
  };
}

export async function cleanupExpiredStateInDb(): Promise<{
  releasedReservations: number;
  sweptRooms: number;
  sweptSessions: number;
  sweptWindows: number;
  sweptLeases: number;
}> {
  if (!hasSupabaseServer()) {
    return {
      releasedReservations: 0,
      sweptRooms: 0,
      sweptSessions: 0,
      sweptWindows: 0,
      sweptLeases: 0,
    };
  }
  const result = (await sbRest("rpc/cleanup_expired_state", "POST", {}).catch(
    () => ({})
  )) as Record<string, unknown>;
  return {
    releasedReservations: Number(result?.releasedReservations ?? 0),
    sweptRooms: Number(result?.sweptRooms ?? 0),
    sweptSessions: Number(result?.sweptSessions ?? 0),
    sweptWindows: Number(result?.sweptWindows ?? 0),
    sweptLeases: Number(result?.sweptLeases ?? 0),
  };
}

export function releaseExpiredReservations(now = Date.now()): number {
  let released = 0;
  for (const [key, r] of localAuth.reservations) {
    if (r.expiresAt <= now) {
      const rec = localAuth.profiles.get(r.payerUserId);
      if (rec) {
        rec.reservedSeconds = Math.max(0, rec.reservedSeconds - r.reservedSeconds);
      }
      localAuth.reservations.delete(key);
      released++;
    }
  }
  return released;
}

/**
 * Records real translation usage without changing a wallet balance.
 */
export async function recordUnbilledTranslationUsage(input: {
  payerUserId: string;
  roomId: string;
  speakerUserId: string;
  listenerUserId: string;
  activeSpeechSeconds: number;
  distinctTranslatedStreams: number;
  idempotencyKey: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  modelUsed?: string;
  providerSessionId?: string | null;
  providerAudioSeconds?: number;
  audioInputTokens?: number;
  audioOutputTokens?: number;
  textInputTokens?: number;
  textOutputTokens?: number;
  estimatedProviderCostUsd?: number;
  firstAudioLatencyMs?: number | null;
  totalLatencyMs?: number | null;
  reconnected?: boolean;
}): Promise<{
  recorded: boolean;
  deduplicated: boolean;
  estimatedProviderCostUsd: number;
}> {
  const cost = Number(Math.max(0, input.estimatedProviderCostUsd ?? 0).toFixed(5));

  if (hasSupabaseServer()) {
    const rows = await sbRest("rpc/record_unbilled_translation_usage", "POST", {
      p_payer_user_id: input.payerUserId,
      p_room_id: input.roomId,
      p_speaker_user_id: input.speakerUserId,
      p_listener_user_id: input.listenerUserId,
      p_active_seconds: Math.max(0, Math.round(input.activeSpeechSeconds)),
      p_streams: Math.max(0, Math.floor(input.distinctTranslatedStreams)),
      p_idempotency_key: input.idempotencyKey,
      p_source_language: input.sourceLanguage ?? "auto",
      p_target_language: input.targetLanguage ?? "multi",
      p_model_used: input.modelUsed ?? "gpt-realtime-translate",
      p_provider_session_id: input.providerSessionId ?? null,
      p_provider_audio_seconds: Math.max(0, input.providerAudioSeconds ?? 0),
      p_audio_input_tokens: Math.max(0, Math.floor(input.audioInputTokens ?? 0)),
      p_audio_output_tokens: Math.max(0, Math.floor(input.audioOutputTokens ?? 0)),
      p_text_input_tokens: Math.max(0, Math.floor(input.textInputTokens ?? 0)),
      p_text_output_tokens: Math.max(0, Math.floor(input.textOutputTokens ?? 0)),
      p_estimated_provider_cost_usd: cost,
      p_first_audio_latency_ms: input.firstAudioLatencyMs ?? null,
      p_total_latency_ms: input.totalLatencyMs ?? null,
      p_reconnected: Boolean(input.reconnected),
    });
    const first = Array.isArray(rows) ? rows[0] : rows;
    if (!first || typeof first !== "object") {
      throw new Error("Supabase did not confirm translation usage recording.");
    }
    return {
      recorded: Boolean(first.recorded),
      deduplicated: Boolean(first.deduplicated),
      estimatedProviderCostUsd: cost,
    };
  }

  if (localAuth.usedIdempotencyKeys.has(input.idempotencyKey)) {
    return { recorded: false, deduplicated: true, estimatedProviderCostUsd: cost };
  }
  localAuth.usedIdempotencyKeys.add(input.idempotencyKey);
  const now = new Date();
  const createdAt = now.toISOString();
  localAuth.usageMetrics.unshift({
    roomId: input.roomId,
    payerUserId: input.payerUserId,
    activeSpeechSeconds: Math.max(0, Math.round(input.activeSpeechSeconds)),
    sourceLanguage: input.sourceLanguage ?? "auto",
    targetLanguage: input.targetLanguage ?? "multi",
    modelUsed: input.modelUsed ?? "gpt-realtime-translate",
    providerAudioSeconds: Math.max(0, input.providerAudioSeconds ?? 0),
    billedSeconds: 0,
    estimatedProviderCostUsd: cost,
    firstAudioLatencyMs: input.firstAudioLatencyMs ?? null,
    reconnected: Boolean(input.reconnected),
    date: createdAt.slice(0, 10),
    month: createdAt.slice(0, 7),
    createdAt,
  });
  return { recorded: true, deduplicated: false, estimatedProviderCostUsd: cost };
}

export async function consumeTranslationSeconds(
  payerUserId: string,
  roomId: string,
  activeSpeechSeconds: number,
  distinctTranslatedStreams: number,
  idempotencyKey?: string,
  meta?: {
    turnId?: string;
    listenerUserId?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
    modelUsed?: string;
    providerSessionId?: string | null;
    providerAudioSeconds?: number;
    audioInputTokens?: number;
    audioOutputTokens?: number;
    textInputTokens?: number;
    textOutputTokens?: number;
    estimatedProviderCostUsd?: number;
    firstAudioLatencyMs?: number | null;
    totalLatencyMs?: number | null;
    reconnected?: boolean;
  }
): Promise<{
  allowed: boolean;
  remainingSeconds: number;
  billedSeconds: number;
  estimatedProviderCostUsd: number;
  deduplicated?: boolean;
}> {
  const settings = await loadAppSettings();
  if (settings.emergencyTranslationShutdown) {
    return {
      allowed: false,
      remainingSeconds: 0,
      billedSeconds: 0,
      estimatedProviderCostUsd: 0,
    };
  }

  const billable = calculateBillableSeconds(
    activeSpeechSeconds,
    distinctTranslatedStreams
  );

  // Release any matching local pre-flight reservation first
  if (meta?.turnId) {
    const prefix = `${payerUserId}:${meta.turnId}:`;
    for (const [key, r] of localAuth.reservations) {
      if (
        key.startsWith(prefix) &&
        (!meta.listenerUserId || r.listenerUserId === meta.listenerUserId)
      ) {
        const prof = localAuth.profiles.get(payerUserId);
        if (prof) {
          prof.reservedSeconds = Math.max(
            0,
            prof.reservedSeconds - r.reservedSeconds
          );
        }
        localAuth.reservations.delete(key);
      }
    }
  }

  if (hasSupabaseServer()) {
    const rows = await sbRest("rpc/consume_translation_seconds_v2", "POST", {
      p_payer_user_id: payerUserId,
      p_room_id: roomId,
      p_active_seconds: Math.max(0, Math.round(activeSpeechSeconds)),
      p_streams: Math.max(0, Math.floor(distinctTranslatedStreams)),
      p_idempotency_key: idempotencyKey ?? null,
      p_turn_id: meta?.turnId ?? null,
      p_listener_user_id: meta?.listenerUserId ?? null,
      p_source_language: meta?.sourceLanguage ?? "auto",
      p_target_language: meta?.targetLanguage ?? "multi",
      p_model_used: meta?.modelUsed ?? "gpt-realtime-translate",
      p_provider_session_id: meta?.providerSessionId ?? null,
      p_provider_audio_seconds:
        meta?.providerAudioSeconds !== undefined
          ? Math.max(0, meta.providerAudioSeconds)
          : null,
      p_audio_input_tokens: Math.max(0, Math.floor(meta?.audioInputTokens ?? 0)),
      p_audio_output_tokens: Math.max(0, Math.floor(meta?.audioOutputTokens ?? 0)),
      p_text_input_tokens: Math.max(0, Math.floor(meta?.textInputTokens ?? 0)),
      p_text_output_tokens: Math.max(0, Math.floor(meta?.textOutputTokens ?? 0)),
      p_estimated_provider_cost_usd:
        meta?.estimatedProviderCostUsd !== undefined
          ? Math.max(0, meta.estimatedProviderCostUsd)
          : null,
      p_first_audio_latency_ms:
        meta?.firstAudioLatencyMs !== undefined ? meta.firstAudioLatencyMs : null,
      p_total_latency_ms:
        meta?.totalLatencyMs !== undefined ? meta.totalLatencyMs : null,
      p_reconnected: Boolean(meta?.reconnected),
    });
    const first = Array.isArray(rows) ? rows[0] : rows;
    const billed = Math.max(0, Number(first?.billed_seconds ?? 0));
    const remaining = Math.max(0, Number(first?.remaining_seconds ?? 0));
    const providerCost =
      meta?.estimatedProviderCostUsd !== undefined
        ? Number(Math.max(0, meta.estimatedProviderCostUsd).toFixed(5))
        : Number((billed * ESTIMATED_PROVIDER_COST_PER_SECOND_USD).toFixed(5));

    // Send deduplicated low-balance email when crossing below 3 minutes
    if (
      billed > 0 &&
      remaining + billed > LOW_BALANCE_WARNING_SECONDS &&
      remaining <= LOW_BALANCE_WARNING_SECONDS
    ) {
      const prof = await getUserProfile(payerUserId).catch(() => null);
      if (prof?.email && prof.lowBalanceAlerts) {
        await sendLowBalanceNotification({
          userId: prof.id,
          email: prof.email,
          fullName: prof.displayName,
          remainingMinutes: Math.floor(remaining / 60),
          dayBucket: todayUtc(),
        }).catch(() => {});
      }
    }

    return {
      allowed: Boolean(first?.allowed),
      remainingSeconds: remaining,
      billedSeconds: billed,
      estimatedProviderCostUsd: providerCost,
      deduplicated: Boolean(first?.deduplicated),
    };
  }

  const rec = ensureLocalProfile(payerUserId);
  if (idempotencyKey && localAuth.usedIdempotencyKeys.has(idempotencyKey)) {
    return {
      allowed: rec.walletSeconds > 0,
      remainingSeconds: rec.walletSeconds,
      billedSeconds: 0,
      estimatedProviderCostUsd: 0,
      deduplicated: true,
    };
  }

  const today = todayUtc();
  if (rec.dailySpentDate !== today) {
    rec.dailySpentDate = today;
    rec.dailySpentSeconds = 0;
  }

  if (billable === 0) {
    return {
      allowed: rec.walletSeconds > 0,
      remainingSeconds: rec.walletSeconds,
      billedSeconds: 0,
      estimatedProviderCostUsd: 0,
    };
  }
  if (
    rec.walletSeconds <= 0 ||
    rec.dailySpentSeconds >= rec.dailySpendLimitSeconds
  ) {
    return {
      allowed: false,
      remainingSeconds: rec.walletSeconds,
      billedSeconds: 0,
      estimatedProviderCostUsd: 0,
    };
  }

  const remainingDailyBudget = Math.max(
    0,
    rec.dailySpendLimitSeconds - rec.dailySpentSeconds
  );
  const beforeBalance = rec.walletSeconds;
  const deducted = Math.min(rec.walletSeconds, billable, remainingDailyBudget);
  rec.walletSeconds = Math.max(0, rec.walletSeconds - deducted);
  rec.reservedSeconds = Math.min(rec.reservedSeconds, rec.walletSeconds);
  rec.dailySpentSeconds += deducted;
  const estimatedProviderCostUsd =
    meta?.estimatedProviderCostUsd !== undefined
      ? Number(Math.max(0, meta.estimatedProviderCostUsd).toFixed(5))
      : Number((deducted * ESTIMATED_PROVIDER_COST_PER_SECOND_USD).toFixed(5));

  if (idempotencyKey) {
    localAuth.usedIdempotencyKeys.add(idempotencyKey);
  }

  localAuth.usageMetrics.unshift({
    roomId,
    payerUserId,
    sourceLanguage: meta?.sourceLanguage ?? "auto",
    targetLanguage: meta?.targetLanguage ?? "en",
    modelUsed: meta?.modelUsed ?? "gpt-realtime-translate",
    providerAudioSeconds: meta?.providerAudioSeconds ?? deducted,
    billedSeconds: deducted,
    estimatedProviderCostUsd,
    firstAudioLatencyMs: meta?.firstAudioLatencyMs ?? null,
    reconnected: Boolean(meta?.reconnected),
    date: today,
    month: monthUtc(),
    createdAt: new Date().toISOString(),
  });

  // Trigger deduplicated low-balance email when crossing below 3 minutes
  if (
    beforeBalance > LOW_BALANCE_WARNING_SECONDS &&
    rec.walletSeconds <= LOW_BALANCE_WARNING_SECONDS &&
    rec.email &&
    rec.lowBalanceAlerts
  ) {
    await sendLowBalanceNotification({
      userId: rec.id,
      email: rec.email,
      fullName: rec.displayName,
      remainingMinutes: Math.floor(rec.walletSeconds / 60),
      dayBucket: today,
    }).catch(() => {});
  }

  return {
    allowed:
      rec.walletSeconds > 0 &&
      rec.dailySpentSeconds < rec.dailySpendLimitSeconds,
    remainingSeconds: rec.walletSeconds,
    billedSeconds: deducted,
    estimatedProviderCostUsd,
  };
}

/* ===========================
   ADMIN OPERATIONS & TELEMETRY
   =========================== */

export async function appendAuditLog(entry: {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  if (hasSupabaseServer()) {
    await sbRest("audit_logs", "POST", {
      actor_user_id: entry.actorUserId ?? null,
      actor_email: entry.actorEmail ?? null,
      action: entry.action,
      target_type: entry.targetType,
      target_id: entry.targetId ?? null,
      metadata: entry.metadata ?? {},
    }).catch(() => {});
    return;
  }
  localAuth.auditLogs.unshift({
    id: randomUUID(),
    actorEmail: entry.actorEmail ?? null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    metadata: entry.metadata ?? {},
    createdAt: new Date().toISOString(),
  });
}

export async function listAuditLogs(): Promise<AuditLogRecord[]> {
  if (hasSupabaseServer()) {
    const rows = await sbRest("audit_logs?order=created_at.desc&limit=50").catch(
      () => []
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      actorEmail: r.actor_email ? String(r.actor_email) : null,
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: r.target_id ? String(r.target_id) : null,
      metadata: (r.metadata as Record<string, unknown>) ?? {},
      createdAt: String(r.created_at),
    }));
  }
  return localAuth.auditLogs.slice(0, 50);
}

export async function listUsersForAdmin(): Promise<UserProfile[]> {
  if (hasSupabaseServer()) {
    const settings = await loadAppSettings();
    const [profileRows, walletRows, notifRows] = await Promise.all([
      sbRest("profiles?order=created_at.desc&limit=100").catch(() => []),
      sbRest(
        "wallets?select=user_id,balance_seconds,reserved_seconds&owner_type=eq.user&limit=200"
      ).catch(() => []),
      sbRest(
        "notification_preferences?select=user_id,low_balance_alerts,payment_receipts,marketing_emails&limit=200"
      ).catch(() => []),
    ]);

    const walletByUser = new Map<
      string,
      { balance_seconds: number; reserved_seconds: number }
    >();
    for (const w of walletRows as Record<string, unknown>[]) {
      if (w.user_id) {
        walletByUser.set(String(w.user_id), {
          balance_seconds: Number(w.balance_seconds ?? 0),
          reserved_seconds: Number(w.reserved_seconds ?? 0),
        });
      }
    }

    const notifByUser = new Map<string, Record<string, unknown>>();
    for (const n of notifRows as Record<string, unknown>[]) {
      if (n.user_id) notifByUser.set(String(n.user_id), n);
    }

    return (profileRows as Record<string, unknown>[]).map((row) => {
      const userId = String(row.id);
      const planId: PlanId = isPlanId(row.plan_id) ? row.plan_id : "payg";
      const plan = getPlan(planId);
      const wallet = walletByUser.get(userId);
      const notif = notifByUser.get(userId);
      const walletSeconds = Math.max(
        0,
        Number(wallet?.balance_seconds ?? row.wallet_seconds ?? 0)
      );
      const reservedSeconds = Math.max(
        0,
        Math.min(Number(wallet?.reserved_seconds ?? 0), walletSeconds)
      );
      const effectiveGroupCap =
        planId === "payg"
          ? settings.paygGroupEnabled
            ? 4
            : 2
          : plan.maxGroupParticipants;

      return {
        id: userId,
        displayName: String(row.display_name ?? ""),
        firstName: extractFirstName(String(row.display_name ?? "")),
        email: row.email ? String(row.email) : null,
        avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
        country: row.country ? String(row.country) : null,
        accountStatus: (row.account_status as AccountStatus) || "active",
        createdAt: String(row.created_at ?? new Date().toISOString()),
        preferredLanguage: isLanguageCode(row.preferred_language)
          ? row.preferred_language
          : null,
        voiceStyle:
          row.voice_style === "warm" || row.voice_style === "clear"
            ? row.voice_style
            : "natural",
        notificationsEnabled: row.notifications_enabled !== false,
        lowBalanceAlerts: notif?.low_balance_alerts !== false,
        paymentReceipts: notif?.payment_receipts !== false,
        marketingEmails: Boolean(notif?.marketing_emails),
        isGuest: row.is_guest !== false,
        planId,
        subscriptionStatus: planId === "payg" ? "none" : "active",
        walletSeconds,
        reservedSeconds,
        availableSeconds: Math.max(0, walletSeconds - reservedSeconds),
        companyWalletId: row.company_wallet_id ? String(row.company_wallet_id) : null,
        dailySpendLimitSeconds: Number(
          row.daily_spend_limit_seconds ?? DEFAULT_DAILY_SPEND_LIMIT_SECONDS
        ),
        maxGroupParticipants: effectiveGroupCap,
      };
    });
  }
  return [...localAuth.profiles.values()]
    .map(toPublicProfile)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function setUserAccountStatus(
  userId: string,
  status: AccountStatus,
  actorEmail?: string | null
): Promise<UserProfile> {
  if (hasSupabaseServer()) {
    await sbRest(`profiles?id=eq.${userId}`, "PATCH", {
      account_status: status,
      updated_at: new Date().toISOString(),
    });
  } else {
    const rec = ensureLocalProfile(userId);
    rec.accountStatus = status;
  }
  await appendAuditLog({
    actorEmail,
    action: `user_status_${status}`,
    targetType: "user",
    targetId: userId,
    metadata: { status },
  });
  return getUserProfile(userId);
}

export async function listOrganizations(): Promise<OrganizationRecord[]> {
  if (hasSupabaseServer()) {
    const [rows, walletRows, memberRows] = await Promise.all([
      sbRest("organizations?order=created_at.desc&limit=50").catch(() => []),
      sbRest(
        "wallets?select=organization_id,balance_seconds&owner_type=eq.organization&limit=100"
      ).catch(() => []),
      sbRest(
        "organization_members?select=organization_id,invited_email,role,status&limit=500"
      ).catch(() => []),
    ]);

    const walletByOrg = new Map<string, number>();
    for (const w of walletRows as Record<string, unknown>[]) {
      if (w.organization_id) {
        walletByOrg.set(
          String(w.organization_id),
          Math.max(0, Number(w.balance_seconds ?? 0))
        );
      }
    }

    const membersByOrg = new Map<
      string,
      { email: string; role: "owner" | "admin" | "employee"; status: string }[]
    >();
    for (const m of memberRows as Record<string, unknown>[]) {
      const oid = String(m.organization_id ?? "");
      if (!oid) continue;
      const list = membersByOrg.get(oid) ?? [];
      const roleVal = String(m.role ?? "employee");
      list.push({
        email: String(m.invited_email ?? ""),
        role:
          roleVal === "owner" || roleVal === "admin" ? roleVal : "employee",
        status: String(m.status ?? "invited"),
      });
      membersByOrg.set(oid, list);
    }

    return (rows as Record<string, unknown>[]).map((r) => {
      const oid = String(r.id);
      return {
        id: oid,
        name: String(r.name),
        negotiatedPricingNotes: String(r.negotiated_pricing_notes ?? ""),
        brandedQrSlug: r.branded_qr_slug ? String(r.branded_qr_slug) : null,
        maxGroupParticipants: Number(r.max_group_participants ?? 15),
        dailySpendLimitSeconds: Number(r.daily_spend_limit_seconds ?? 180000),
        monthlySpendLimitSeconds: Number(r.monthly_spend_limit_seconds ?? 3600000),
        walletSeconds: walletByOrg.get(oid) ?? 0,
        status: (r.status as OrganizationRecord["status"]) || "active",
        members: membersByOrg.get(oid) ?? [],
        createdAt: String(r.created_at),
      };
    });
  }
  return [...localAuth.organizations.values()];
}

export async function createOrganization(
  input: {
    name: string;
    negotiatedPricingNotes: string;
    maxGroupParticipants?: number;
    dailySpendLimitSeconds?: number;
  },
  actorEmail?: string | null
): Promise<OrganizationRecord> {
  const slug =
    input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32) +
    "-" +
    randomBytes(2).toString("hex");

  const org: OrganizationRecord = {
    id: randomUUID(),
    name: input.name.trim(),
    negotiatedPricingNotes: input.negotiatedPricingNotes.trim(),
    brandedQrSlug: slug,
    maxGroupParticipants: Math.max(
      2,
      Math.min(50, Math.floor(input.maxGroupParticipants ?? 15))
    ),
    dailySpendLimitSeconds: Math.max(
      600,
      Math.floor(input.dailySpendLimitSeconds ?? 180_000)
    ),
    monthlySpendLimitSeconds: 3_600_000,
    walletSeconds: 0,
    status: "active",
    members: [],
    createdAt: new Date().toISOString(),
  };

  if (hasSupabaseServer()) {
    await sbRest("organizations", "POST", {
      id: org.id,
      name: org.name,
      negotiated_pricing_notes: org.negotiatedPricingNotes,
      branded_qr_slug: org.brandedQrSlug,
      max_group_participants: org.maxGroupParticipants,
      daily_spend_limit_seconds: org.dailySpendLimitSeconds,
    });
    await sbRest("wallets", "POST", {
      owner_type: "organization",
      organization_id: org.id,
      balance_seconds: 0,
      reserved_seconds: 0,
    }).catch(() => {});
  } else {
    localAuth.organizations.set(org.id, org);
  }

  await appendAuditLog({
    actorEmail,
    action: "organization_created",
    targetType: "organization",
    targetId: org.id,
    metadata: { name: org.name },
  });
  return org;
}

export async function allocateOrganizationMinutes(
  orgId: string,
  minutes: number,
  reason: string,
  actorEmail?: string | null
): Promise<OrganizationRecord> {
  const seconds = Math.max(60, Math.floor(minutes) * 60);
  if (!hasSupabaseServer()) {
    const org = localAuth.organizations.get(orgId);
    if (!org) throw new Error("Organization not found.");
    org.walletSeconds += seconds;
    await appendAuditLog({
      actorEmail,
      action: "organization_minutes_allocated",
      targetType: "organization",
      targetId: orgId,
      metadata: { minutes, seconds, reason },
    });
    return { ...org };
  }

  const walletRows = await sbRest(`wallets?organization_id=eq.${orgId}`);
  const wallet = walletRows[0];
  if (!wallet) throw new Error("Organization wallet not found.");
  const nextBal = Number(wallet.balance_seconds ?? 0) + seconds;
  await sbRest(`wallets?id=eq.${wallet.id}`, "PATCH", {
    balance_seconds: nextBal,
    updated_at: new Date().toISOString(),
  });
  await sbRest("wallet_ledger", "POST", {
    wallet_id: wallet.id,
    transaction_type: "business_allocation",
    seconds_delta: seconds,
    balance_after_seconds: nextBal,
    reference_type: "admin_allocation",
    reference_id: orgId,
    description: reason || `Allocated ${minutes} business minutes`,
    idempotency_key: `org-alloc:${orgId}:${randomUUID()}`,
  });
  await appendAuditLog({
    actorEmail,
    action: "organization_minutes_allocated",
    targetType: "organization",
    targetId: orgId,
    metadata: { minutes, seconds, reason },
  });
  const list = await listOrganizations();
  const found = list.find((o) => o.id === orgId);
  if (!found) throw new Error("Organization not found.");
  return { ...found, walletSeconds: nextBal };
}

export async function inviteOrganizationMember(
  orgId: string,
  email: string,
  role: "admin" | "employee",
  actorEmail?: string | null
): Promise<OrganizationRecord> {
  const cleanEmail = email.trim().toLowerCase();
  if (hasSupabaseServer()) {
    const existingProfiles = await sbRest(
      `profiles?select=id&email=eq.${encodeURIComponent(cleanEmail)}&limit=1`
    ).catch(() => []);
    const matchedUserId = existingProfiles[0]?.id
      ? String(existingProfiles[0].id)
      : null;

    await sbRest(
      "organization_members?on_conflict=organization_id,invited_email",
      "POST",
      {
        organization_id: orgId,
        user_id: matchedUserId,
        invited_email: cleanEmail,
        role,
        status: matchedUserId ? "active" : "invited",
        updated_at: new Date().toISOString(),
      },
      "resolution=merge-duplicates,return=minimal"
    );
    await appendAuditLog({
      actorEmail,
      action: "organization_member_invited",
      targetType: "organization",
      targetId: orgId,
      metadata: { email: cleanEmail, role, linkedUser: Boolean(matchedUserId) },
    });
    const list = await listOrganizations();
    const found = list.find((o) => o.id === orgId);
    if (!found) throw new Error("Organization not found.");
    return found;
  }

  const org = localAuth.organizations.get(orgId);
  if (!org) throw new Error("Organization not found.");
  if (!org.members.some((m) => m.email === cleanEmail)) {
    org.members.push({ email: cleanEmail, role, status: "invited" });
  }
  await appendAuditLog({
    actorEmail,
    action: "organization_member_invited",
    targetType: "organization",
    targetId: orgId,
    metadata: { email: cleanEmail, role },
  });
  return { ...org };
}

export function recordTranslationError(roomId: string, code: string, message: string) {
  const safeMsg = message.slice(0, 240);
  if (hasSupabaseServer()) {
    const validUuid =
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(roomId);
    void sbRest(
      "translation_errors",
      "POST",
      {
        room_id: validUuid ? roomId : null,
        code: code.slice(0, 64),
        message: safeMsg,
      },
      "return=minimal"
    ).catch(() => {});
  }
  localAuth.translationErrors.unshift({
    id: randomUUID(),
    roomId,
    code,
    message: safeMsg,
    createdAt: new Date().toISOString(),
  });
  if (localAuth.translationErrors.length > 100) {
    localAuth.translationErrors.length = 100;
  }
}

export function getUsageAndErrorSummary() {
  const totalBilledSeconds = localAuth.usageMetrics.reduce(
    (sum, r) => sum + r.billedSeconds,
    0
  );
  const totalEstimatedProviderCostUsd = Number(
    localAuth.usageMetrics
      .reduce((sum, r) => sum + r.estimatedProviderCostUsd, 0)
      .toFixed(4)
  );
  const { dailyUsd, monthlyUsd } = getGlobalProviderSpend();
  return {
    totalBilledSeconds,
    totalEstimatedProviderCostUsd,
    dailyProviderCostUsd: Number(dailyUsd.toFixed(4)),
    monthlyProviderCostUsd: Number(monthlyUsd.toFixed(4)),
    translationErrors: localAuth.translationErrors.slice(0, 30),
  };
}

export async function getUsageAndErrorSummaryAsync() {
  if (!hasSupabaseServer()) {
    return getUsageAndErrorSummary();
  }
  const [summaryRows, errRows] = await Promise.all([
    sbRest("rpc/get_provider_usage_summary", "POST", {}).catch(() => []),
    sbRest("translation_errors?order=created_at.desc&limit=30").catch(() => []),
  ]);
  const first = Array.isArray(summaryRows) ? summaryRows[0] : summaryRows;
  return {
    totalBilledSeconds: Number(first?.total_billed_seconds ?? 0),
    totalEstimatedProviderCostUsd: Number(first?.total_provider_cost_usd ?? 0),
    dailyProviderCostUsd: Number(first?.daily_provider_cost_usd ?? 0),
    monthlyProviderCostUsd: Number(first?.monthly_provider_cost_usd ?? 0),
    translationErrors: (errRows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      roomId: r.room_id ? String(r.room_id) : "",
      code: String(r.code ?? "TRANSLATION_ERROR"),
      message: String(r.message ?? ""),
      createdAt: String(r.created_at ?? new Date().toISOString()),
    })),
  };
}

export async function getTranslationEngineMetricsAsync(): Promise<TranslationEngineMetrics> {
  if (hasSupabaseServer()) {
    const raw = (await sbRest("rpc/get_translation_engine_metrics", "POST", {}).catch(
      () => null
    )) as Partial<TranslationEngineMetrics> | null;
    if (raw) {
      return {
        totalSessions: Number(raw.totalSessions ?? 0),
        totalCustomerSeconds: Number(raw.totalCustomerSeconds ?? 0),
        totalProviderAudioSeconds: Number(raw.totalProviderAudioSeconds ?? 0),
        totalProviderCostUsd: Number(raw.totalProviderCostUsd ?? 0),
        dailyProviderCostUsd: Number(raw.dailyProviderCostUsd ?? 0),
        monthlyProviderCostUsd: Number(raw.monthlyProviderCostUsd ?? 0),
        avgFirstAudioLatencyMs:
          raw.avgFirstAudioLatencyMs !== undefined && raw.avgFirstAudioLatencyMs !== null
            ? Number(raw.avgFirstAudioLatencyMs)
            : null,
        p50FirstAudioLatencyMs:
          raw.p50FirstAudioLatencyMs !== undefined && raw.p50FirstAudioLatencyMs !== null
            ? Number(raw.p50FirstAudioLatencyMs)
            : null,
        p95FirstAudioLatencyMs:
          raw.p95FirstAudioLatencyMs !== undefined && raw.p95FirstAudioLatencyMs !== null
            ? Number(raw.p95FirstAudioLatencyMs)
            : null,
        reconnectionRatePct: Number(raw.reconnectionRatePct ?? 0),
        failedTranslationsCount: Number(raw.failedTranslationsCount ?? 0),
        byModel: Array.isArray(raw.byModel) ? raw.byModel : [],
        byDirection: Array.isArray(raw.byDirection) ? raw.byDirection : [],
        topLanguages: Array.isArray(raw.topLanguages) ? raw.topLanguages : [],
      };
    }
  }

  // Local offline fallback computation from actual recorded metrics (never invented)
  const rows = localAuth.usageMetrics;
  const { dailyUsd, monthlyUsd } = getGlobalProviderSpend();
  const latencies = rows
    .map((r) => r.firstAudioLatencyMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const avgLat =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;
  const p50 =
    latencies.length > 0
      ? latencies[Math.floor(latencies.length * 0.5)] ?? null
      : null;
  const p95 =
    latencies.length > 0
      ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ??
        null
      : null;

  const modelMap = new Map<
    string,
    {
      model: string;
      sessions: number;
      customerSeconds: number;
      providerAudioSeconds: number;
      estimatedCostUsd: number;
      latencies: number[];
    }
  >();
  const dirMap = new Map<
    string,
    {
      direction: string;
      source: string;
      target: string;
      sessions: number;
      customerSeconds: number;
      estimatedCostUsd: number;
      latencies: number[];
    }
  >();
  const langMap = new Map<string, { language: string; sessions: number; customerSeconds: number }>();

  for (const r of rows) {
    const m = modelMap.get(r.modelUsed) ?? {
      model: r.modelUsed,
      sessions: 0,
      customerSeconds: 0,
      providerAudioSeconds: 0,
      estimatedCostUsd: 0,
      latencies: [],
    };
    m.sessions += 1;
    m.customerSeconds += r.billedSeconds;
    m.providerAudioSeconds += r.providerAudioSeconds;
    m.estimatedCostUsd += r.estimatedProviderCostUsd;
    if (r.firstAudioLatencyMs !== null) m.latencies.push(r.firstAudioLatencyMs);
    modelMap.set(r.modelUsed, m);

    const dk = `${r.sourceLanguage}->${r.targetLanguage}`;
    const d = dirMap.get(dk) ?? {
      direction: dk,
      source: r.sourceLanguage,
      target: r.targetLanguage,
      sessions: 0,
      customerSeconds: 0,
      estimatedCostUsd: 0,
      latencies: [],
    };
    d.sessions += 1;
    d.customerSeconds += r.billedSeconds;
    d.estimatedCostUsd += r.estimatedProviderCostUsd;
    if (r.firstAudioLatencyMs !== null) d.latencies.push(r.firstAudioLatencyMs);
    dirMap.set(dk, d);

    const lg = langMap.get(r.targetLanguage) ?? {
      language: r.targetLanguage,
      sessions: 0,
      customerSeconds: 0,
    };
    lg.sessions += 1;
    lg.customerSeconds += r.billedSeconds;
    langMap.set(r.targetLanguage, lg);
  }

  const reconnectedCount = rows.filter((r) => r.reconnected).length;

  return {
    totalSessions: rows.length,
    totalCustomerSeconds: rows.reduce((s, r) => s + r.billedSeconds, 0),
    totalProviderAudioSeconds: Number(
      rows.reduce((s, r) => s + r.providerAudioSeconds, 0).toFixed(2)
    ),
    totalProviderCostUsd: Number(
      rows.reduce((s, r) => s + r.estimatedProviderCostUsd, 0).toFixed(5)
    ),
    dailyProviderCostUsd: Number(dailyUsd.toFixed(5)),
    monthlyProviderCostUsd: Number(monthlyUsd.toFixed(5)),
    avgFirstAudioLatencyMs: avgLat,
    p50FirstAudioLatencyMs: p50,
    p95FirstAudioLatencyMs: p95,
    reconnectionRatePct:
      rows.length > 0 ? Number(((reconnectedCount / rows.length) * 100).toFixed(2)) : 0,
    failedTranslationsCount: localAuth.translationErrors.length,
    byModel: [...modelMap.values()].map((m) => ({
      model: m.model,
      sessions: m.sessions,
      customerSeconds: m.customerSeconds,
      providerAudioSeconds: Number(m.providerAudioSeconds.toFixed(2)),
      estimatedCostUsd: Number(m.estimatedCostUsd.toFixed(5)),
      avgLatencyMs:
        m.latencies.length > 0
          ? Math.round(m.latencies.reduce((a, b) => a + b, 0) / m.latencies.length)
          : null,
    })),
    byDirection: [...dirMap.values()].map((d) => ({
      direction: d.direction,
      source: d.source,
      target: d.target,
      sessions: d.sessions,
      customerSeconds: d.customerSeconds,
      estimatedCostUsd: Number(d.estimatedCostUsd.toFixed(5)),
      avgLatencyMs:
        d.latencies.length > 0
          ? Math.round(d.latencies.reduce((a, b) => a + b, 0) / d.latencies.length)
          : null,
    })),
    topLanguages: [...langMap.values()].sort(
      (a, b) => b.customerSeconds - a.customerSeconds
    ),
  };
}

export function _resetLocalAuthForTesting() {
  localAuth.sessions.clear();
  localAuth.profiles.clear();
  localAuth.transactions.clear();
  localAuth.usedIdempotencyKeys.clear();
  localAuth.reservations.clear();
  localAuth.organizations.clear();
  localAuth.auditLogs.length = 0;
  localAuth.usageMetrics.length = 0;
  localAuth.translationErrors.length = 0;
}
