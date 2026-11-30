import { z } from "zod";
import { isLanguageCode } from "../../../lib/languages";
import {
  createEarlyAccessRegistration,
  getEarlyAccessByEmail,
} from "../../../lib/inquiries-server";
import { getUserProfile, resolveIdentity } from "../../../lib/profile-server";
import { checkRateLimit } from "../../../lib/rooms-server";
import { RoomError } from "../../../lib/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EarlyAccessSchema = z.object({
  fullName: z.string().trim().max(120).optional().default(""),
  email: z.string().trim().email("Enter a valid email address.").max(160),
  preferredLanguage: z
    .string()
    .trim()
    .refine(isLanguageCode, "Unsupported language.")
    .optional(),
  country: z.string().trim().max(80).optional().default(""),
});

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request);
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    const profile = await getUserProfile(identity.id);
    const registration = profile.email
      ? await getEarlyAccessByEmail(profile.email)
      : null;
    return Response.json({ profile, registration }, { headers });
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not check early-access status.",
      },
      { status: 500, headers }
    );
  }
}

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const ip =
      request.headers.get("x-vercel-forwarded-for") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "local";
    await checkRateLimit(`early-access:${ip}`, 20, 60_000);

    const raw = await request.text();
    if (raw.length > 2048) {
      return Response.json(
        { error: "Request too large." },
        { status: 413, headers }
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return Response.json({ error: "Invalid JSON." }, { status: 400, headers });
    }

    const parsed = EarlyAccessSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Please enter a valid email address.",
        },
        { status: 400, headers }
      );
    }

    let userId: string | null = null;
    try {
      const identity = await resolveIdentity(request);
      userId = identity.id;
      if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    } catch {
      // Allow standalone early-access registration
    }

    const { record, alreadyRegistered, capacityFull } =
      await createEarlyAccessRegistration({
        userId,
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        preferredLanguage: parsed.data.preferredLanguage ?? null,
        country: parsed.data.country,
      });

    if (capacityFull) {
      return Response.json(
        { error: "Early-access registration capacity is currently full." },
        { status: 409, headers }
      );
    }

    return Response.json(
      {
        registration: record,
        alreadyRegistered,
        message: alreadyRegistered
          ? "You're already registered for early access."
          : "You're registered for WeLingo early access. Registration is free.",
      },
      { status: alreadyRegistered ? 200 : 201, headers }
    );
  } catch (err) {
    const status = err instanceof RoomError ? err.status : 500;
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not save your early-access registration.",
      },
      { status, headers }
    );
  }
}
