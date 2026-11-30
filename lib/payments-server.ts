/**
 * Server-authoritative Payment Provider Adapter Layer (Section 15).
 *
 * Supported providers:
 * 1. Flutterwave (Default for Tanzania-registered entity: supports international
 *    Visa/Mastercard, M-Pesa / Tigo Pesa / Airtel Money, USD/TZS hosted checkout,
 *    verif-hash webhook verification, and server-side transaction verification).
 * 2. Stripe (Optional adapter for foreign-entity deployments: Checkout Sessions +
 *    HMAC-SHA256 webhook signature verification + recurring subscriptions).
 * 3. Sandbox (Development / automated testing ONLY: enforces the exact same
 *    pending checkout -> HMAC-signed webhook -> idempotent server wallet credit
 *    lifecycle; NEVER credits on browser redirect or unverified requests).
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  dollarsToPaygMinutes,
  getPlan,
  isPersonalPlanId,
  PAYG_MAX_PURCHASE_USD,
  PAYG_MIN_PURCHASE_USD,
  type PersonalPlanId,
} from "./billing";
import { loadAppSettings } from "./config";
import { getPaymentProviderName, validateServerEnv } from "./env";
import {
  cancelUserSubscription,
  creditWalletFromVerifiedPayment,
  getUserProfile,
  hasSupabaseServer,
} from "./profile-server";
import {
  sendPaymentReceipt,
  sendSubscriptionNotification,
} from "./email-server";

export type PaymentProvider = "flutterwave" | "stripe" | "sandbox";
export type PaymentKind =
  | "payg_minutes"
  | "subscription_initial"
  | "subscription_renewal";
export type PaymentStatus =
  | "pending"
  | "confirmed"
  | "failed"
  | "cancelled"
  | "refunded";

export type PaymentRecord = {
  id: string;
  userId: string;
  provider: PaymentProvider;
  providerSessionId: string;
  providerTransactionId: string | null;
  kind: PaymentKind;
  planId: PersonalPlanId | null;
  amountUsd: number;
  currency: string;
  minutesToCredit: number;
  status: PaymentStatus;
  checkoutUrl: string;
  failureReason: string | null;
  confirmedAt: string | null;
  createdAt: string;
};

export type PaymentEventRecord = {
  id: string;
  paymentId: string | null;
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  signatureVerified: boolean;
  processingStatus: "received" | "processed" | "ignored" | "failed";
  errorMessage: string | null;
  createdAt: string;
};

type LocalPaymentStore = {
  payments: Map<string, PaymentRecord>;
  events: PaymentEventRecord[];
  processedEventIds: Set<string>;
};

const scope = globalThis as typeof globalThis & { welPayments?: LocalPaymentStore };
const localPayments: LocalPaymentStore = (scope.welPayments ??= {
  payments: new Map(),
  events: [],
  processedEventIds: new Set(),
});

async function sbRest(path: string, method = "GET", body?: unknown) {
  const db = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const role = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${db}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: role!,
      Authorization: `Bearer ${role!}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Payment storage request failed (${res.status}).`);
  }
  return res.json();
}

function mapPaymentRow(r: Record<string, unknown>): PaymentRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    provider: r.provider as PaymentProvider,
    providerSessionId: String(r.provider_session_id ?? ""),
    providerTransactionId: r.provider_transaction_id
      ? String(r.provider_transaction_id)
      : null,
    kind: r.kind as PaymentKind,
    planId: (r.plan_id as PersonalPlanId | null) ?? null,
    amountUsd: Number(r.amount_usd ?? 0),
    currency: String(r.currency ?? "USD"),
    minutesToCredit: Number(r.minutes_to_credit ?? 0),
    status: r.status as PaymentStatus,
    checkoutUrl: String(r.checkout_url ?? ""),
    failureReason: r.failure_reason ? String(r.failure_reason) : null,
    confirmedAt: r.confirmed_at ? String(r.confirmed_at) : null,
    createdAt: String(r.created_at ?? new Date().toISOString()),
  };
}

export function getSandboxWebhookSecret(): string {
  return (
    process.env.SANDBOX_WEBHOOK_SECRET?.trim() ||
    "welingo-dev-sandbox-webhook-signing-key"
  );
}

export function signSandboxWebhook(rawBody: string): string {
  return createHmac("sha256", getSandboxWebhookSecret())
    .update(rawBody)
    .digest("hex");
}

function safeCompare(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function createCheckoutSession(input: {
  userId: string;
  origin: string;
  kind: "payg_minutes" | "subscription_initial";
  amountUsd?: number;
  planId?: string;
}): Promise<PaymentRecord> {
  const settings = await loadAppSettings();
  if (settings.appMode === "PRELAUNCH" || settings.appMode === "MAINTENANCE") {
    throw new Error(
      "Payments are currently disabled until commercial launch is authorized."
    );
  }

  const env = validateServerEnv();
  const provider = getPaymentProviderName();
  if (!env.payments.configured) {
    throw new Error(
      `Payments unavailable. Missing configuration: ${env.payments.missing.join(", ")}.`
    );
  }

  const profile = await getUserProfile(input.userId);
  if (profile.accountStatus !== "active") {
    throw new Error("Your account is not eligible to make purchases.");
  }

  let amountUsd = 0;
  let minutesToCredit = 0;
  let planId: PersonalPlanId | null = null;
  let title = "";

  if (input.kind === "payg_minutes") {
    const rounded = Math.round(Number(input.amountUsd ?? 0) * 100) / 100;
    if (
      !Number.isFinite(rounded) ||
      rounded < PAYG_MIN_PURCHASE_USD ||
      rounded > PAYG_MAX_PURCHASE_USD
    ) {
      throw new Error(
        `Pay As You Go purchases must be between $${PAYG_MIN_PURCHASE_USD} and $${PAYG_MAX_PURCHASE_USD}.`
      );
    }
    amountUsd = rounded;
    minutesToCredit = dollarsToPaygMinutes(rounded);
    if (minutesToCredit <= 0) {
      throw new Error(`Minimum purchase is $${PAYG_MIN_PURCHASE_USD}.`);
    }
    title = `WeLingo Pay As You Go (${minutesToCredit} min)`;
  } else {
    if (input.planId === "business") {
      throw new Error(
        "WeLingo Business uses custom pricing. Please talk to sales."
      );
    }
    if (!isPersonalPlanId(input.planId) || input.planId === "payg") {
      throw new Error("Select Starter, Plus, or Pro subscription.");
    }
    const plan = getPlan(input.planId);
    planId = input.planId;
    amountUsd = plan.priceUsd ?? 0;
    minutesToCredit = plan.includedMinutes;
    title = `WeLingo ${plan.name} (${minutesToCredit} min/month)`;
  }

  const paymentId = randomUUID();
  const baseOrigin = input.origin.replace(/\/$/, "");
  const successUrl = `${baseOrigin}/payments/success?paymentId=${paymentId}`;
  const cancelUrl = `${baseOrigin}/payments/cancelled?paymentId=${paymentId}`;

  let providerSessionId = `sess_${paymentId}`;
  let checkoutUrl = `/payments/sandbox/${paymentId}`;

  if (provider === "flutterwave") {
    const res = await fetch("https://api.flutterwave.com/v3/payments", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tx_ref: paymentId,
        amount: amountUsd,
        currency: "USD",
        redirect_url: successUrl,
        payment_options: "card,mobilemoneytanzania,mobilemoneykenya,mobilemoneyuganda",
        customer: {
          email: profile.email || `${profile.id}@users.welingo.app`,
          name: profile.displayName || "WeLingo User",
        },
        customizations: {
          title: "WeLingo",
          description: title,
        },
        meta: {
          paymentId,
          userId: input.userId,
          kind: input.kind,
          planId: planId ?? "payg",
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const flw = (await res.json()) as {
      status?: string;
      message?: string;
      data?: { link?: string };
    };
    if (!res.ok || flw.status !== "success" || !flw.data?.link) {
      throw new Error(
        flw.message || "Could not initialize Flutterwave checkout."
      );
    }
    providerSessionId = paymentId;
    checkoutUrl = flw.data.link;
  } else if (provider === "stripe") {
    const isSub = input.kind === "subscription_initial" && Boolean(planId);
    const form = new URLSearchParams();
    form.set("mode", isSub ? "subscription" : "payment");
    form.set("success_url", successUrl);
    form.set("cancel_url", cancelUrl);
    form.set("client_reference_id", paymentId);
    form.set("metadata[paymentId]", paymentId);
    form.set("metadata[userId]", input.userId);
    form.set("metadata[kind]", input.kind);
    if (planId) form.set("metadata[planId]", planId);
    if (isSub && planId) {
      form.set("subscription_data[metadata][userId]", input.userId);
      form.set("subscription_data[metadata][planId]", planId);
      form.set("subscription_data[metadata][paymentId]", paymentId);
    }
    if (profile.email) form.set("customer_email", profile.email);
    form.set("line_items[0][quantity]", "1");
    form.set("line_items[0][price_data][currency]", "usd");
    form.set(
      "line_items[0][price_data][unit_amount]",
      String(Math.round(amountUsd * 100))
    );
    if (isSub) {
      form.set("line_items[0][price_data][recurring][interval]", "month");
    }
    form.set("line_items[0][price_data][product_data][name]", title);

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const stripe = (await res.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!res.ok || !stripe.id || !stripe.url) {
      throw new Error(
        stripe.error?.message || "Could not initialize Stripe checkout."
      );
    }
    providerSessionId = stripe.id;
    checkoutUrl = stripe.url;
  }

  const record: PaymentRecord = {
    id: paymentId,
    userId: input.userId,
    provider,
    providerSessionId,
    providerTransactionId: null,
    kind: input.kind,
    planId,
    amountUsd,
    currency: "USD",
    minutesToCredit,
    status: "pending",
    checkoutUrl,
    failureReason: null,
    confirmedAt: null,
    createdAt: new Date().toISOString(),
  };

  if (hasSupabaseServer()) {
    await sbRest("payments", "POST", {
      id: record.id,
      user_id: record.userId,
      provider: record.provider,
      provider_session_id: record.providerSessionId,
      kind: record.kind,
      plan_id: record.planId,
      amount_usd: record.amountUsd,
      currency: record.currency,
      minutes_to_credit: record.minutesToCredit,
      status: "pending",
      checkout_url: record.checkoutUrl,
    });
  } else {
    localPayments.payments.set(record.id, record);
  }

  return record;
}

export async function getPaymentById(
  paymentId: string
): Promise<PaymentRecord | null> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(`payments?id=eq.${encodeURIComponent(paymentId)}`);
    return rows[0] ? mapPaymentRow(rows[0]) : null;
  }
  const found = localPayments.payments.get(paymentId);
  return found ? { ...found } : null;
}

export async function listUserPayments(userId: string): Promise<PaymentRecord[]> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      `payments?user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=30`
    );
    return (rows as Record<string, unknown>[]).map(mapPaymentRow);
  }
  return [...localPayments.payments.values()]
    .filter((p) => p.userId === userId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 30);
}

export async function listAllPaymentsForAdmin(): Promise<{
  payments: PaymentRecord[];
  failedEvents: PaymentEventRecord[];
}> {
  if (hasSupabaseServer()) {
    const [payRows, evtRows] = await Promise.all([
      sbRest("payments?order=created_at.desc&limit=100"),
      sbRest(
        "payment_events?processing_status=eq.failed&order=created_at.desc&limit=50"
      ),
    ]);
    return {
      payments: (payRows as Record<string, unknown>[]).map(mapPaymentRow),
      failedEvents: (evtRows as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        paymentId: r.payment_id ? String(r.payment_id) : null,
        provider: r.provider as PaymentProvider,
        providerEventId: String(r.provider_event_id),
        eventType: String(r.event_type),
        signatureVerified: Boolean(r.signature_verified),
        processingStatus: r.processing_status as PaymentEventRecord["processingStatus"],
        errorMessage: r.error_message ? String(r.error_message) : null,
        createdAt: String(r.created_at),
      })),
    };
  }
  return {
    payments: [...localPayments.payments.values()].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    ),
    failedEvents: localPayments.events.filter(
      (e) => e.processingStatus === "failed"
    ),
  };
}

function verifyStripeSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return idx === -1 ? [kv, ""] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    })
  );
  if (!parts.t || !parts.v1) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false;
  const expected = createHmac("sha256", secret)
    .update(`${parts.t}.${rawBody}`)
    .digest("hex");
  return safeCompare(expected, parts.v1);
}

async function logPaymentEvent(evt: {
  paymentId: string | null;
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  signatureVerified: boolean;
  processingStatus: "received" | "processed" | "ignored" | "failed";
  errorMessage?: string;
  payload?: unknown;
}) {
  if (hasSupabaseServer()) {
    await sbRest("payment_events", "POST", {
      payment_id: evt.paymentId,
      provider: evt.provider,
      provider_event_id: evt.providerEventId,
      event_type: evt.eventType,
      signature_verified: evt.signatureVerified,
      processing_status: evt.processingStatus,
      error_message: evt.errorMessage ?? null,
      payload: evt.payload ?? {},
    }).catch(() => {});
  } else {
    localPayments.events.unshift({
      id: randomUUID(),
      paymentId: evt.paymentId,
      provider: evt.provider,
      providerEventId: evt.providerEventId,
      eventType: evt.eventType,
      signatureVerified: evt.signatureVerified,
      processingStatus: evt.processingStatus,
      errorMessage: evt.errorMessage ?? null,
      createdAt: new Date().toISOString(),
    });
  }
}

/**
 * Verifies cryptographic webhook signatures from Flutterwave, Stripe, or Sandbox
 * and atomically credits the user's wallet ONLY upon server-confirmed settlement.
 */
export async function processPaymentWebhook(req: Request, rawBody: string): Promise<{
  ok: boolean;
  status: number;
  credited: boolean;
  deduplicated?: boolean;
  paymentStatus?: PaymentStatus;
  error?: string;
}> {
  const flwHash = req.headers.get("verif-hash") || "";
  const stripeSig = req.headers.get("stripe-signature") || "";
  const sandboxSig = req.headers.get("x-welingo-webhook-signature") || "";

  let provider: PaymentProvider;
  let signatureVerified = false;

  if (flwHash) {
    provider = "flutterwave";
    const expected = process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim() || "";
    signatureVerified = Boolean(expected) && safeCompare(flwHash, expected);
  } else if (stripeSig) {
    provider = "stripe";
    const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || "";
    signatureVerified =
      Boolean(secret) && verifyStripeSignature(rawBody, stripeSig, secret);
  } else if (sandboxSig) {
    // Disallow sandbox webhook processing in production or when live provider is active
    const prodBlocked =
      Boolean(process.env.VERCEL) && process.env.WELINGO_ENV === "production";
    if (
      prodBlocked ||
      (process.env.WELINGO_MODE === "live" &&
        getPaymentProviderName() !== "sandbox")
    ) {
      return {
        ok: false,
        status: 403,
        credited: false,
        error: "Sandbox webhooks are disabled in production mode.",
      };
    }
    provider = "sandbox";
    signatureVerified = safeCompare(sandboxSig, signSandboxWebhook(rawBody));
  } else {
    return {
      ok: false,
      status: 401,
      credited: false,
      error: "Missing webhook signature.",
    };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return { ok: false, status: 400, credited: false, error: "Invalid JSON." };
  }

  const eventId = String(
    parsed.eventId ||
      parsed.id ||
      (parsed.data as Record<string, unknown> | undefined)?.id ||
      randomUUID()
  );
  const eventType = String(parsed.event || parsed.type || "unknown");

  if (!signatureVerified) {
    await logPaymentEvent({
      paymentId: null,
      provider,
      providerEventId: `invalid:${eventId}:${Date.now()}`,
      eventType,
      signatureVerified: false,
      processingStatus: "failed",
      errorMessage: "Webhook signature verification failed.",
    });
    return {
      ok: false,
      status: 401,
      credited: false,
      error: "Invalid webhook signature.",
    };
  }

  // Idempotent duplicate webhook event guard (persisted in Supabase `payment_events` when live)
  const dedupeKey = `${provider}:${eventId}`;
  if (hasSupabaseServer()) {
    const existingEvt = await sbRest(
      `payment_events?select=id&provider_event_id=eq.${encodeURIComponent(
        dedupeKey
      )}&limit=1`
    ).catch(() => []);
    if (Array.isArray(existingEvt) && existingEvt.length > 0) {
      return { ok: true, status: 200, credited: false, deduplicated: true };
    }
  } else if (localPayments.processedEventIds.has(dedupeKey)) {
    return { ok: true, status: 200, credited: false, deduplicated: true };
  }

  // Extract paymentId, provider transaction ID, and normalized outcome
  let paymentId = "";
  let providerTxId = "";
  let outcome: "confirmed" | "failed" | "cancelled" | "ignored" = "ignored";
  let failureReason: string | null = null;

  if (provider === "flutterwave") {
    const data = (parsed.data ?? {}) as Record<string, unknown>;
    paymentId = String(data.tx_ref ?? "");
    providerTxId = String(data.id ?? "");
    const statusStr = String(data.status ?? "").toLowerCase();
    if (eventType === "charge.completed" && statusStr === "successful") {
      // Double-verify server-side with Flutterwave Verify API before trusting amount/status
      const verifyRes = await fetch(
        `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(
          providerTxId
        )}/verify`,
        {
          headers: {
            Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        }
      );
      const verified = (await verifyRes.json()) as {
        status?: string;
        data?: { status?: string; amount?: number; currency?: string; tx_ref?: string };
      };
      const payment = await getPaymentById(paymentId);
      if (
        verifyRes.ok &&
        verified.status === "success" &&
        verified.data?.status === "successful" &&
        verified.data?.tx_ref === paymentId &&
        payment &&
        Number(verified.data.amount) >= payment.amountUsd - 0.01
      ) {
        outcome = "confirmed";
      } else {
        outcome = "failed";
        failureReason = "Server-side transaction verification mismatch.";
      }
    } else if (statusStr === "failed") {
      outcome = "failed";
      failureReason = String(data.processor_response || "Payment failed.");
    } else if (statusStr === "cancelled") {
      outcome = "cancelled";
    }
  } else if (provider === "stripe") {
    const obj = ((parsed.data as Record<string, unknown> | undefined)?.object ??
      {}) as Record<string, unknown>;
    const meta = (obj.metadata ?? {}) as Record<string, unknown>;
    paymentId = String(meta.paymentId || obj.client_reference_id || "");
    providerTxId = String(obj.subscription || obj.payment_intent || obj.id || "");
    if (
      eventType === "checkout.session.completed" &&
      String(obj.payment_status) === "paid"
    ) {
      outcome = "confirmed";
    } else if (eventType === "customer.subscription.deleted") {
      const subUserId = String(meta.userId || "");
      if (subUserId) {
        await cancelUserSubscription(subUserId).catch(() => {});
      }
      await logPaymentEvent({
        paymentId: null,
        provider,
        providerEventId: dedupeKey,
        eventType,
        signatureVerified: true,
        processingStatus: "processed",
      });
      return { ok: true, status: 200, credited: false };
    } else if (
      eventType === "invoice.paid" &&
      String(obj.billing_reason || "") === "subscription_cycle"
    ) {
      const subDetails = (obj.subscription_details as Record<string, unknown> | undefined)
        ?.metadata as Record<string, unknown> | undefined;
      const renewUserId = String(subDetails?.userId || meta.userId || "");
      const renewPlanId = String(subDetails?.planId || meta.planId || "");
      if (renewUserId && isPersonalPlanId(renewPlanId) && renewPlanId !== "payg") {
        const plan = getPlan(renewPlanId);
        const renewalId = randomUUID();
        if (hasSupabaseServer()) {
          await sbRest("payments", "POST", {
            id: renewalId,
            user_id: renewUserId,
            provider: "stripe",
            provider_session_id: `inv_${eventId}`,
            kind: "subscription_renewal",
            plan_id: renewPlanId,
            amount_usd: plan.priceUsd ?? 0,
            currency: "USD",
            minutes_to_credit: plan.includedMinutes,
            status: "pending",
          }).catch(() => {});
        }
        paymentId = renewalId;
        outcome = "confirmed";
      }
    } else if (
      eventType === "checkout.session.async_payment_failed" ||
      eventType === "payment_intent.payment_failed" ||
      eventType === "invoice.payment_failed"
    ) {
      outcome = "failed";
      failureReason = "Payment declined by issuer.";
    } else if (eventType === "checkout.session.expired") {
      outcome = "cancelled";
    }
  } else {
    // Signed Sandbox webhook
    paymentId = String(parsed.paymentId ?? "");
    providerTxId = String(parsed.transactionId ?? `sbx_${eventId}`);
    if (eventType === "payment.confirmed") {
      outcome = "confirmed";
    } else if (eventType === "payment.failed") {
      outcome = "failed";
      failureReason = String(parsed.reason || "Payment declined in sandbox.");
    } else if (eventType === "payment.cancelled") {
      outcome = "cancelled";
    }
  }

  const payment = paymentId ? await getPaymentById(paymentId) : null;
  if (!payment) {
    await logPaymentEvent({
      paymentId: null,
      provider,
      providerEventId: dedupeKey,
      eventType,
      signatureVerified: true,
      processingStatus: "ignored",
      errorMessage: "Unknown payment reference.",
    });
    return { ok: true, status: 200, credited: false };
  }

  if (outcome === "confirmed") {
    const creditResult = await creditWalletFromVerifiedPayment({
      paymentId: payment.id,
      userId: payment.userId,
      providerTransactionId: providerTxId,
      kind: payment.kind,
      planId: payment.planId,
      amountUsd: payment.amountUsd,
      minutesToCredit: payment.minutesToCredit,
      idempotencyKey: `pay-confirm:${payment.id}`,
    });

    if (!hasSupabaseServer()) {
      const localPay = localPayments.payments.get(payment.id);
      if (localPay && localPay.status === "pending") {
        localPay.status = "confirmed";
        localPay.providerTransactionId = providerTxId;
        localPay.confirmedAt = new Date().toISOString();
      }
      localPayments.processedEventIds.add(dedupeKey);
    }

    await logPaymentEvent({
      paymentId: payment.id,
      provider,
      providerEventId: dedupeKey,
      eventType,
      signatureVerified: true,
      processingStatus: "processed",
    });

    // Send verified payment receipt / subscription confirmation email if user has email
    if (creditResult.credited) {
      const profile = await getUserProfile(payment.userId).catch(() => null);
      if (profile?.email && profile.paymentReceipts !== false) {
        const desc =
          payment.kind === "payg_minutes"
            ? `Pay As You Go (${payment.minutesToCredit} min)`
            : `${getPlan(payment.planId).name} Plan (${payment.minutesToCredit} min/month)`;
        await sendPaymentReceipt({
          paymentId: payment.id,
          email: profile.email,
          fullName: profile.displayName,
          amountUsd: payment.amountUsd,
          minutesCredited: payment.minutesToCredit,
          description: desc,
        }).catch(() => {});
        if (payment.planId && payment.planId !== "payg") {
          await sendSubscriptionNotification({
            eventId: payment.id,
            email: profile.email,
            fullName: profile.displayName,
            planName: getPlan(payment.planId).name,
            action:
              payment.kind === "subscription_renewal" ? "renewed" : "activated",
          }).catch(() => {});
        }
      }
    }

    return {
      ok: true,
      status: 200,
      credited: creditResult.credited,
      deduplicated: !creditResult.credited,
      paymentStatus: "confirmed",
    };
  }

  if (outcome === "failed" || outcome === "cancelled") {
    if (hasSupabaseServer()) {
      await sbRest(`payments?id=eq.${payment.id}&status=eq.pending`, "PATCH", {
        status: outcome,
        failure_reason: failureReason,
        updated_at: new Date().toISOString(),
      }).catch(() => {});
    } else {
      const localPay = localPayments.payments.get(payment.id);
      if (localPay && localPay.status === "pending") {
        localPay.status = outcome;
        localPay.failureReason = failureReason;
      }
      localPayments.processedEventIds.add(dedupeKey);
    }

    await logPaymentEvent({
      paymentId: payment.id,
      provider,
      providerEventId: dedupeKey,
      eventType,
      signatureVerified: true,
      processingStatus: outcome === "failed" ? "failed" : "processed",
      errorMessage: failureReason ?? undefined,
    });

    return {
      ok: true,
      status: 200,
      credited: false,
      paymentStatus: outcome,
    };
  }

  return { ok: true, status: 200, credited: false };
}

export function _resetLocalPaymentsForTesting() {
  localPayments.payments.clear();
  localPayments.events.length = 0;
  localPayments.processedEventIds.clear();
}
