import { randomUUID } from "node:crypto";
import { z } from "zod";
import { validateServerEnv } from "../../../../lib/env";
import {
  getPaymentById,
  processPaymentWebhook,
  signSandboxWebhook,
} from "../../../../lib/payments-server";
import {
  hasSupabaseServer,
  resolveIdentity,
} from "../../../../lib/profile-server";
import {
  arePaymentsEnabled,
  isTestingMode,
} from "../../../../lib/app-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SandboxTriggerSchema = z.object({
  paymentId: z.string().uuid(),
  outcome: z.enum(["confirmed", "failed", "cancelled"]),
});

/**
 * Sandbox checkout simulator used ONLY during local/sandbox testing.
 * Generates a real HMAC-SHA256 signed webhook payload and submits it through
 * the exact same `processPaymentWebhook` verifier used in production.
 * Disabled automatically in production deployments or live payment provider mode.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };

  if (isTestingMode() || !arePaymentsEnabled()) {
    return Response.json(
      { error: "Sandbox payment simulation is disabled." },
      { status: 403, headers }
    );
  }

  if (
    isTestingMode() ||
    !arePaymentsEnabled() ||
    !validateServerEnv().payments.configured
  ) {
    return Response.json(
      { error: "Sandbox payment simulation is disabled." },
      { status: 403, headers }
    );
  }

  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    const parsed = SandboxTriggerSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid sandbox checkout action." },
        { status: 400, headers }
      );
    }

    const payment = await getPaymentById(parsed.data.paymentId);
    if (!payment || payment.userId !== identity.id) {
      return Response.json(
        { error: "Payment session not found." },
        { status: 404, headers }
      );
    }

    const eventPayload = JSON.stringify({
      eventId: `sbx_evt_${randomUUID()}`,
      event:
        parsed.data.outcome === "confirmed"
          ? "payment.confirmed"
          : parsed.data.outcome === "failed"
          ? "payment.failed"
          : "payment.cancelled",
      paymentId: payment.id,
      transactionId: `sbx_tx_${payment.id.slice(0, 8)}`,
      reason:
        parsed.data.outcome === "failed"
          ? "Card declined (sandbox simulation)"
          : undefined,
    });

    const sig = signSandboxWebhook(eventPayload);
    const syntheticReq = new Request(request.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": sig,
      },
      body: eventPayload,
    });

    const result = await processPaymentWebhook(syntheticReq, eventPayload);
    return Response.json(result, { status: result.status, headers });
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Sandbox checkout trigger failed.",
      },
      { status: 400, headers }
    );
  }
}
