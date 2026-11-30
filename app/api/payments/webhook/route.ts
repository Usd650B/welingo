import { processPaymentWebhook } from "../../../../lib/payments-server";
import { arePaymentsEnabled } from "../../../../lib/app-mode";
import { validateServerEnv } from "../../../../lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!arePaymentsEnabled() || !validateServerEnv().payments.configured) {
    return Response.json(
      { error: "Payment processing is disabled." },
      { status: 503, headers }
    );
  }
  try {
    const rawBody = await request.text();
    if (rawBody.length > 65_536) {
      return Response.json(
        { error: "Webhook payload too large." },
        { status: 413, headers }
      );
    }
    const result = await processPaymentWebhook(request, rawBody);
    if (!result.ok) {
      return Response.json(
        { error: result.error || "Webhook verification failed." },
        { status: result.status, headers }
      );
    }
    return Response.json(
      {
        received: true,
        credited: result.credited,
        deduplicated: Boolean(result.deduplicated),
        paymentStatus: result.paymentStatus,
      },
      { status: 200, headers }
    );
  } catch {
    return Response.json(
      { error: "Webhook processing error." },
      { status: 500, headers }
    );
  }
}
