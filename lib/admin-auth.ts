import { timingSafeEqual } from "node:crypto";
import { getUserProfile, resolveIdentity } from "./profile-server";

export async function authorizeAdmin(
  request: Request
): Promise<{ authorized: boolean; actorEmail: string | null }> {
  const configuredToken = process.env.ADMIN_ACCESS_TOKEN?.trim();
  const configuredEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (!configuredToken && configuredEmails.length === 0) {
    const devAllowed = !process.env.VERCEL && process.env.WELINGO_MODE !== "live";
    return { authorized: devAllowed, actorEmail: devAllowed ? "local-admin" : null };
  }

  if (configuredToken) {
    const provided =
      request.headers.get("x-admin-token")?.trim() ||
      request.headers
        .get("authorization")
        ?.replace(/^Bearer\s+/i, "")
        .trim() ||
      "";
    if (
      provided.length === configuredToken.length &&
      timingSafeEqual(Buffer.from(provided), Buffer.from(configuredToken))
    ) {
      return { authorized: true, actorEmail: "token-admin" };
    }
  }

  if (configuredEmails.length > 0) {
    try {
      const identity = await resolveIdentity(request, { allowGuestFallback: false });
      const profile = await getUserProfile(identity.id);
      if (profile.email && configuredEmails.includes(profile.email.toLowerCase())) {
        return { authorized: true, actorEmail: profile.email };
      }
    } catch {
      return { authorized: false, actorEmail: null };
    }
  }

  return { authorized: false, actorEmail: null };
}
