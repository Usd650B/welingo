import { z } from "zod";
import { PAYG_MAX_PURCHASE_USD, PAYG_MIN_PURCHASE_USD } from "../../../../lib/billing";
import { createCheckoutSession } from "../../../../lib/payments-server";
import { hasSupabaseServer, resolveIdentity } from "../../../../lib/profile-server";
import { arePaymentsEnabled } from "../../../../lib/app-mode";
import { validateServerEnv } from "../../../../lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CheckoutSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("payg_minutes"),
    amountUsd: z.number().min(PAYG_MIN_PURCHASE_USD).max(PAYG_MAX_PURCHASE_USD),
  }),
  z.object({
    kind: z.literal("subscription_initial"),
    planId: z.string().min(1).max(32),
  }),
]);

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (!arePaymentsEnabled()) {
    return Response.json(
      { error: "Checkout is paused while WeLingo validates live voice testing." },
      { status: 403, headers }
    );
  }
  const paymentEnvironment = validateServerEnv();
  if (!paymentEnvironment.payments.configured) {
    return Response.json(
      { error: "A real payment gateway is not configured." },
      { status: 503, headers }
    );
  }
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);

    const raw = await request.text();
    if (raw.length > 1024) {
      return Response.json(
        { error: "Request too large." },
        { status: 413, headers }
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(raw);
    } catch {
      return Response.json({ error: "Invalid JSON." }, { status: 400, headers });
    }

    const parsed = CheckoutSchema.safeParse(parsedBody);
    if (!parsed.success) {
      return Response.json(
        {
          error: `Choose a valid personal subscription or Pay As You Go amount (minimum $${PAYG_MIN_PURCHASE_USD}).`,
        },
        { status: 400, headers }
      );
    }

    const url = new URL(request.url);
    const forwardedHost =
      request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    const forwardedProto =
      request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      url.protocol.replace(":", "");
    const isPreviewDeploy = process.env.VERCEL_ENV === "preview";
    const reqOrigin =
      (!isPreviewDeploy && process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "")) ||
      (forwardedHost ? `${forwardedProto}://${forwardedHost}` : url.origin);

    const payment = await createCheckoutSession({
      userId: identity.id,
      origin: reqOrigin,
      kind: parsed.data.kind,
      ...(parsed.data.kind === "payg_minutes"
        ? { amountUsd: parsed.data.amountUsd }
        : { planId: parsed.data.planId }),
    });

    return Response.json(
      {
        payment,
        checkoutUrl: payment.checkoutUrl,
      },
      { status: 201, headers }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not initiate payment checkout.";
    const status = message.includes("Authentication required")
      ? 401
      : message.includes("disabled")
      ? 403
      : message.includes("Missing configuration")
      ? 503
      : 400;
    return Response.json({ error: message }, { status, headers });
  }
}
