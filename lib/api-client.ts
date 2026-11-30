"use client";

import type { PersonalPlanId, PlanId } from "./billing";
import type { LanguageCode, VoiceStyle } from "./languages";
import type { Member, Mode, Room, RoomState } from "./rooms";
import type { UserProfile, WalletTransaction } from "./profile-server";
import type {
  BusinessInquiryRecord,
  EarlyAccessRecord,
  InquiryStatus,
} from "./inquiries-server";
import { getSupabaseBrowserClient } from "./supabase-browser";

export type {
  BusinessInquiryRecord,
  EarlyAccessRecord,
  InquiryStatus,
  LanguageCode,
  Member,
  Mode,
  PersonalPlanId,
  PlanId,
  Room,
  RoomState,
  UserProfile,
  VoiceStyle,
  WalletTransaction,
};

export type RoomPreview = {
  mode: Mode;
  hostName: string;
  state: RoomState;
  participantCount: number;
  limit: number;
  isFull: boolean;
  sponsorshipEnabled?: boolean;
};

export type AudioTokenPayload = {
  token: string | null;
  url: string | null;
  mode: "live" | "demo";
};

export type Snapshot = {
  room: Room;
  me: string;
  invite?: string;
  code?: string;
  conflict?: boolean;
  audio?: AudioTokenPayload;
};

export class RoomApiError extends Error {
  status: number;
  code?: string;
  activeRoomId?: string;
  constructor(
    message: string,
    status: number,
    extra?: { code?: string; activeRoomId?: string }
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.activeRoomId = extra?.activeRoomId;
  }
}

export async function roomApi<T = Snapshot>(
  action: string,
  fields: Record<string, unknown> = {}
): Promise<T> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
    cache: "no-store",
  });
  let data: { error?: string; code?: string; activeRoomId?: string } & T;
  try {
    data = (await res.json()) as {
      error?: string;
      code?: string;
      activeRoomId?: string;
    } & T;
  } catch {
    throw new RoomApiError(
      "Unable to reach WeLingo right now. Please try again.",
      res.status || 503
    );
  }
  if (!res.ok || data.error) {
    throw new RoomApiError(data.error || "Request failed.", res.status, {
      code: data.code,
      activeRoomId: data.activeRoomId,
    });
  }
  return data;
}

export async function fetchProfile(): Promise<UserProfile> {
  const res = await fetch("/api/profile", { cache: "no-store" });
  const data = (await res.json()) as { profile?: UserProfile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || "Could not load your profile.");
  }
  return data.profile;
}

export async function saveProfile(patch: {
  displayName?: string;
  country?: string;
  preferredLanguage?: LanguageCode;
  voiceStyle?: VoiceStyle;
  notificationsEnabled?: boolean;
  lowBalanceAlerts?: boolean;
  paymentReceipts?: boolean;
  marketingEmails?: boolean;
}): Promise<UserProfile> {
  const res = await fetch("/api/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
    cache: "no-store",
  });
  const data = (await res.json()) as { profile?: UserProfile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || "Could not update your profile.");
  }
  return data.profile;
}

export async function registerFreeProfile(payload: {
  displayName: string;
  email: string;
  preferredLanguage?: LanguageCode;
}): Promise<UserProfile> {
  const res = await fetch("/api/profile", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const data = (await res.json()) as { profile?: UserProfile; error?: string };
  if (!res.ok || !data.profile) {
    throw new Error(data.error || "Could not register account.");
  }
  return data.profile;
}

export async function submitBusinessInquiry(payload: {
  fullName: string;
  companyName: string;
  workEmail: string;
  country: string;
  phoneOrWhatsapp: string;
  employeeEstimate: string;
  businessNeeds: string;
  website?: string;
}): Promise<{ inquiry: BusinessInquiryRecord; message: string }> {
  const res = await fetch("/api/business-inquiries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const data = (await res.json()) as {
    inquiry?: BusinessInquiryRecord;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.inquiry) {
    throw new Error(data.error || "Could not submit your inquiry.");
  }
  return {
    inquiry: data.inquiry,
    message: data.message || "Your inquiry has been submitted.",
  };
}

export async function submitEarlyAccess(payload: {
  fullName?: string;
  email: string;
  preferredLanguage?: LanguageCode;
  country?: string;
}): Promise<{
  registration: EarlyAccessRecord;
  alreadyRegistered: boolean;
  message: string;
}> {
  const res = await fetch("/api/early-access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const data = (await res.json()) as {
    registration?: EarlyAccessRecord;
    alreadyRegistered?: boolean;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.registration) {
    throw new Error(data.error || "Could not register for early access.");
  }
  return {
    registration: data.registration,
    alreadyRegistered: Boolean(data.alreadyRegistered),
    message: data.message || "Early-access registration saved.",
  };
}

export async function signOutAccount(): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (sb) {
    await sb.auth.signOut().catch(() => {});
  }
  await fetch("/api/profile", { method: "POST", cache: "no-store" });
}

export async function deleteAccount(): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (sb) {
    await sb.auth.signOut().catch(() => {});
  }
  const res = await fetch("/api/profile", {
    method: "DELETE",
    cache: "no-store",
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Could not delete account.");
  }
}

export type SignInContext = {
  next?: string;
  intent?: "early-access";
};

const AUTH_CTX_STORAGE_KEY = "wl-auth-ctx";

function persistAuthContext(ctx: SignInContext) {
  if (typeof window === "undefined") return;
  try {
    if (ctx.next || ctx.intent) {
      window.sessionStorage.setItem(AUTH_CTX_STORAGE_KEY, JSON.stringify(ctx));
    } else {
      window.sessionStorage.removeItem(AUTH_CTX_STORAGE_KEY);
    }
  } catch {
    /* ignore storage quota/privacy mode errors */
  }
}

export function consumeStoredAuthContext(): SignInContext {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.sessionStorage.getItem(AUTH_CTX_STORAGE_KEY);
    if (!raw) return {};
    window.sessionStorage.removeItem(AUTH_CTX_STORAGE_KEY);
    const parsed = JSON.parse(raw) as SignInContext;
    return {
      ...(typeof parsed.next === "string" ? { next: parsed.next } : {}),
      ...(parsed.intent === "early-access" ? { intent: "early-access" } : {}),
    };
  } catch {
    return {};
  }
}

function buildAuthCallbackUrl(ctx: SignInContext): string {
  persistAuthContext(ctx);
  // Keep callback URL free of variable query params so strict Supabase
  // redirect allow-lists always match `${origin}/auth/callback`.
  return `${window.location.origin}/auth/callback`;
}

/** Converts raw Supabase Auth errors into friendly, non-technical messages. */
export function friendlyAuthError(raw: unknown): string {
  const msg = (raw instanceof Error ? raw.message : String(raw ?? "")).toLowerCase();
  const seconds = msg.match(/after (\d+) seconds?/)?.[1];
  if (seconds) return `Please wait ${seconds} seconds before requesting another code.`;
  if (msg.includes("email rate limit") || msg.includes("over_email_send_rate_limit")) {
    return "Email code limit reached right now. Please sign in with your email and password instead.";
  }
  if (msg.includes("rate limit") || msg.includes("too many")) {
    return "Too many attempts right now. Please use email and password or try again shortly.";
  }
  if (msg.includes("code verifier")) {
    return "This sign-in link was opened in a different browser than where it was requested. Open it in the same browser, or sign in with your email and password.";
  }
  if (msg.includes("expired") || (msg.includes("invalid") && msg.includes("token"))) {
    return "That code is incorrect or has expired. Check your email or sign in with your password.";
  }
  if (msg.includes("provider is not enabled") || msg.includes("unsupported provider")) {
    return "Google sign-in isn't available yet. Please continue with your email.";
  }
  if (msg.includes("signups not allowed") || msg.includes("signup is disabled")) {
    return "New sign-ups are temporarily paused. Please try again later.";
  }
  if (msg.includes("invalid email") || msg.includes("unable to validate email")) {
    return "Please enter a valid email address.";
  }
  if (msg.includes("email address not authorized") || msg.includes("not authorized")) {
    return "We can't send email to this address yet. Please sign in with email and password instead.";
  }
  if (msg.includes("failed to fetch") || msg.includes("network")) {
    return "You appear to be offline. Check your connection and try again.";
  }
  return raw instanceof Error && raw.message ? raw.message : "Something went wrong. Please try again.";
}

export class AuthApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Signs in with email + password via the server and binds the HttpOnly session cookie. */
export async function signInWithEmailPassword(
  payload: { email: string; password: string },
  ctx: SignInContext = {}
): Promise<string> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      email: payload.email.trim(),
      password: payload.password,
      ...(ctx.next ? { next: ctx.next } : {}),
      ...(ctx.intent ? { intent: ctx.intent } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    redirectTo?: string;
    error?: string;
    code?: string;
  };
  if (!res.ok || !data.redirectTo) {
    throw new AuthApiError(
      data.error || "Incorrect email or password.",
      res.status || 400,
      data.code
    );
  }
  return data.redirectTo;
}

/** Creates a free WeLingo account with email + password and signs in immediately. */
export async function signUpWithEmailPassword(
  payload: { fullName?: string; email: string; password: string },
  ctx: SignInContext = {}
): Promise<string> {
  const res = await fetch("/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      ...(payload.fullName?.trim() ? { fullName: payload.fullName.trim() } : {}),
      email: payload.email.trim(),
      password: payload.password,
      ...(ctx.next ? { next: ctx.next } : {}),
      ...(ctx.intent ? { intent: ctx.intent } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    redirectTo?: string;
    error?: string;
    code?: string;
  };
  if (!res.ok || !data.redirectTo) {
    throw new AuthApiError(
      data.error || "We couldn't create your account right now.",
      res.status || 400,
      data.code
    );
  }
  return data.redirectTo;
}

/**
 * Hands a verified Supabase session to the WeLingo server, which re-verifies
 * the token with Supabase and sets the HttpOnly session cookie.
 */
export async function bindSupabaseSession(
  session: { access_token: string; refresh_token: string },
  ctx: SignInContext
): Promise<string> {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      ...(ctx.next ? { next: ctx.next } : {}),
      ...(ctx.intent ? { intent: ctx.intent } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    redirectTo?: string;
    error?: string;
  };
  if (!res.ok || !data.redirectTo) {
    throw new Error(data.error || "We couldn't finish signing you in.");
  }
  return data.redirectTo;
}

export async function startGoogleSignIn(ctx: SignInContext = {}): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    throw new Error("Google sign-in isn't available right now.");
  }
  const { error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: buildAuthCallbackUrl(ctx),
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) {
    throw new Error(friendlyAuthError(error));
  }
}

/** Sends a one-time sign-in code (and fallback link) to the given email. */
export async function sendEmailSignInCode(
  email: string,
  ctx: SignInContext = {}
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) throw new Error("Email sign-in isn't available right now.");
  const { error } = await sb.auth.signInWithOtp({
    email: email.trim(),
    options: {
      shouldCreateUser: true,
      emailRedirectTo: buildAuthCallbackUrl(ctx),
    },
  });
  if (error) throw new Error(friendlyAuthError(error));
}

/** Verifies the emailed code, then binds the session. Returns the redirect path. */
export async function verifyEmailSignInCode(
  email: string,
  code: string,
  ctx: SignInContext = {}
): Promise<string> {
  const sb = getSupabaseBrowserClient();
  if (!sb) throw new Error("Email sign-in isn't available right now.");
  const { data, error } = await sb.auth.verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: "email",
  });
  if (error || !data.session) {
    throw new Error(friendlyAuthError(error ?? new Error("invalid token")));
  }
  return bindSupabaseSession(data.session, ctx);
}

/** Sends a password reset link to the user's email address. */
export async function requestPasswordReset(email: string): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) throw new Error("Password reset isn't available right now.");
  const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/auth/reset-password`,
  });
  if (error) throw new Error(friendlyAuthError(error));
}

export function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? "";
  } catch {
    const parts = trimmed.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? trimmed;
  }
}
