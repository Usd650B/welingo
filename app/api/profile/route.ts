import { z } from "zod";
import { isLanguageCode } from "../../../lib/languages";
import { isAuthorizedTesterEmail, isTestingMode } from "../../../lib/app-mode";
import {
  buildSessionCookie,
  deleteUserAccount,
  getUserProfile,
  hasSupabaseServer,
  resolveIdentity,
  signOutSession,
  updateUserProfile,
} from "../../../lib/profile-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LanguageCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(16)
  .refine(isLanguageCode, "Unsupported language code.");

const UpdateProfileSchema = z
  .object({
    displayName: z.string().max(48).optional(),
    country: z.string().max(80).optional(),
    preferredLanguage: LanguageCodeSchema.optional(),
    voiceStyle: z.enum(["natural", "warm", "clear"]).optional(),
    notificationsEnabled: z.boolean().optional(),
    lowBalanceAlerts: z.boolean().optional(),
    paymentReceipts: z.boolean().optional(),
    marketingEmails: z.boolean().optional(),
  })
  .strict(); // Rejects any client attempt to pass walletSeconds, planId, etc.

const LocalDevRegisterSchema = z.object({
  displayName: z.string().trim().min(1, "Enter your name.").max(48),
  email: z.string().trim().email("Enter a valid email address.").max(160),
  country: z.string().trim().max(80).optional(),
  preferredLanguage: LanguageCodeSchema.optional(),
});

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    const profile = await getUserProfile(identity.id);
    return Response.json(
      {
        profile: {
          ...profile,
          testerAccess:
            isTestingMode() && isAuthorizedTesterEmail(profile.email),
        },
      },
      { headers }
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Could not load profile.";
    const status = msg.includes("Authentication required")
      ? 401
      : msg.includes("suspended")
      ? 403
      : 503;
    return Response.json({ error: msg }, { status, headers });
  }
}

export async function PATCH(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    const raw = await request.text();
    if (raw.length > 2048) {
      return Response.json(
        { error: "Request too large." },
        { status: 413, headers }
      );
    }
    const parsed = UpdateProfileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid profile update. Protected fields cannot be edited directly." },
        { status: 400, headers }
      );
    }
    const profile = await updateUserProfile(identity.id, parsed.data);
    return Response.json(
      {
        profile: {
          ...profile,
          testerAccess:
            isTestingMode() && isAuthorizedTesterEmail(profile.email),
        },
      },
      { headers }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not save profile.";
    const status = msg.includes("Authentication required") ? 401 : 400;
    return Response.json({ error: msg }, { status, headers });
  }
}

/**
 * Local-dev-only identity binding when Supabase Auth is NOT configured.
 * Strictly disabled in production or whenever Supabase Auth is configured so
 * real Google OAuth cannot be bypassed.
 */
export async function PUT(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (hasSupabaseServer() || process.env.WELINGO_MODE === "live" || process.env.VERCEL) {
    return Response.json(
      { error: "Sign in with Google OAuth to create or access your account." },
      { status: 403, headers }
    );
  }

  try {
    const identity = await resolveIdentity(request);
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    const raw = await request.text();
    if (raw.length > 2048) {
      return Response.json(
        { error: "Request too large." },
        { status: 413, headers }
      );
    }
    const parsed = LocalDevRegisterSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return Response.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Enter your name and a valid email address.",
        },
        { status: 400, headers }
      );
    }
    const profile = await updateUserProfile(identity.id, {
      displayName: parsed.data.displayName,
      email: parsed.data.email,
      country: parsed.data.country,
      preferredLanguage: parsed.data.preferredLanguage,
      markRegistered: true,
    });
    return Response.json({ profile }, { headers });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Could not register account." },
      { status: 400, headers }
    );
  }
}

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request);
    await signOutSession(identity.sessionHash);
    headers.set("Set-Cookie", buildSessionCookie(request.url, "", true));
    return Response.json({ signedOut: true }, { headers });
  } catch {
    headers.set("Set-Cookie", buildSessionCookie(request.url, "", true));
    return Response.json({ signedOut: true }, { headers });
  }
}

export async function DELETE(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    await deleteUserAccount(identity.id, identity.sessionHash);
    headers.set("Set-Cookie", buildSessionCookie(request.url, "", true));
    return Response.json({ deleted: true }, { headers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not delete account.";
    const status = msg.includes("Authentication required") ? 401 : 500;
    return Response.json({ error: msg }, { status, headers });
  }
}
