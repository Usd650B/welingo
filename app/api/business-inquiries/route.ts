import { z } from "zod";
import { createBusinessInquiry } from "../../../lib/inquiries-server";
import { resolveIdentity } from "../../../lib/profile-server";
import { checkRateLimit } from "../../../lib/rooms-server";
import { RoomError } from "../../../lib/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BusinessInquirySchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name.").max(120),
  companyName: z.string().trim().min(2, "Enter your company name.").max(140),
  workEmail: z.string().trim().email("Enter a valid work email.").max(160),
  country: z.string().trim().min(2, "Enter your country.").max(80),
  phoneOrWhatsapp: z
    .string()
    .trim()
    .min(5, "Enter a phone or WhatsApp number.")
    .max(40),
  employeeEstimate: z
    .string()
    .trim()
    .min(1, "Select an estimated team size.")
    .max(60),
  businessNeeds: z
    .string()
    .trim()
    .min(10, "Briefly describe your business needs (at least 10 characters).")
    .max(1500),
  /** Invisible spam honeypot field — must stay empty. */
  website: z.string().max(120).optional().default(""),
});

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const ip =
      request.headers.get("x-vercel-forwarded-for") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "local";
    await checkRateLimit(`biz-inquiry:${ip}`, 10, 60_000);

    const raw = await request.text();
    if (raw.length > 4096) {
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

    const parsed = BusinessInquirySchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Please complete all required fields.",
        },
        { status: 400, headers }
      );
    }

    // Silent honeypot reject for automated spam bots
    if (parsed.data.website.trim().length > 0) {
      return Response.json(
        { message: "Thank you. Your inquiry has been received." },
        { status: 200, headers }
      );
    }

    let userId: string | null = null;
    try {
      const identity = await resolveIdentity(request);
      userId = identity.id;
      if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    } catch {
      // Allow anonymous business inquiry submission
    }

    const { inquiry, duplicate } = await createBusinessInquiry({
      userId,
      fullName: parsed.data.fullName,
      companyName: parsed.data.companyName,
      workEmail: parsed.data.workEmail,
      country: parsed.data.country,
      phoneOrWhatsapp: parsed.data.phoneOrWhatsapp,
      employeeEstimate: parsed.data.employeeEstimate,
      businessNeeds: parsed.data.businessNeeds,
    });

    return Response.json(
      {
        inquiry,
        duplicate,
        message: duplicate
          ? "We already received your recent inquiry for this company and our team will reach out shortly."
          : "Thank you. Your inquiry has been received and our team will contact you shortly.",
      },
      { status: duplicate ? 200 : 201, headers }
    );
  } catch (err) {
    const status = err instanceof RoomError ? err.status : 500;
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not submit your inquiry right now.",
      },
      { status, headers }
    );
  }
}
