/**
 * Production transactional email adapter (Resend or generic webhook).
 * - Supports all 6 MVP email flows with idempotency deduplication.
 * - Respects marketing consent & unsubscribe status.
 * - NEVER claims an email was sent if the provider rejected the request or is unconfigured.
 */

export type EmailTemplate =
  | "early_access_confirmation"
  | "business_inquiry_confirmation"
  | "payment_receipt"
  | "subscription_notification"
  | "low_balance_warning"
  | "launch_announcement";

export type EmailSendResult = {
  sent: boolean;
  deduplicated?: boolean;
  provider: "resend" | "webhook" | "none";
  error?: string;
};

type LocalEmailStore = {
  sentKeys: Set<string>;
};

const scope = globalThis as typeof globalThis & { welEmail?: LocalEmailStore };
const localEmail: LocalEmailStore = (scope.welEmail ??= {
  sentKeys: new Set(),
});

function supabaseEnv() {
  return {
    db: process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, ""),
    role: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

async function hasDeliveredKey(key: string): Promise<boolean> {
  if (localEmail.sentKeys.has(key)) return true;
  const { db, role } = supabaseEnv();
  if (!db || !role) return false;
  try {
    const res = await fetch(
      `${db}/rest/v1/email_deliveries?select=id&idempotency_key=eq.${encodeURIComponent(
        key
      )}&status=eq.sent`,
      {
        headers: { apikey: role, Authorization: `Bearer ${role}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return false;
    const rows = (await res.json()) as unknown[];
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

async function recordDelivery(params: {
  idempotencyKey: string;
  recipientEmail: string;
  template: EmailTemplate;
  provider: string;
  status: "sent" | "failed" | "skipped";
  errorMessage?: string;
}) {
  if (params.status === "sent") {
    localEmail.sentKeys.add(params.idempotencyKey);
  }
  const { db, role } = supabaseEnv();
  if (!db || !role) return;
  await fetch(`${db}/rest/v1/email_deliveries`, {
    method: "POST",
    headers: {
      apikey: role,
      Authorization: `Bearer ${role}`,
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates",
    },
    body: JSON.stringify({
      idempotency_key: params.idempotencyKey,
      recipient_email: params.recipientEmail,
      template: params.template,
      provider: params.provider,
      status: params.status,
      error_message: params.errorMessage ?? null,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function dispatchEmail(payload: {
  to: string;
  subject: string;
  text: string;
  html: string;
  template: EmailTemplate;
  idempotencyKey: string;
}): Promise<EmailSendResult> {
  if (await hasDeliveredKey(payload.idempotencyKey)) {
    return { sent: true, deduplicated: true, provider: "none" };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();

  if (resendKey && from) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": payload.idempotencyKey.slice(0, 128),
        },
        body: JSON.stringify({
          from,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        await recordDelivery({
          idempotencyKey: payload.idempotencyKey,
          recipientEmail: payload.to,
          template: payload.template,
          provider: "resend",
          status: "failed",
          errorMessage: errText.slice(0, 300),
        });
        return { sent: false, provider: "resend", error: `Resend rejected request (${res.status}).` };
      }
      await recordDelivery({
        idempotencyKey: payload.idempotencyKey,
        recipientEmail: payload.to,
        template: payload.template,
        provider: "resend",
        status: "sent",
      });
      return { sent: true, provider: "resend" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      await recordDelivery({
        idempotencyKey: payload.idempotencyKey,
        recipientEmail: payload.to,
        template: payload.template,
        provider: "resend",
        status: "failed",
        errorMessage: msg.slice(0, 300),
      });
      return { sent: false, provider: "resend", error: msg };
    }
  }

  const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.EMAIL_WEBHOOK_SECRET
            ? { Authorization: `Bearer ${process.env.EMAIL_WEBHOOK_SECRET}` }
            : {}),
        },
        body: JSON.stringify({
          from: from || "WeLingo <no-reply@welingo.app>",
          to: payload.to,
          subject: payload.subject,
          text: payload.text,
          html: payload.html,
          idempotencyKey: payload.idempotencyKey,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        await recordDelivery({
          idempotencyKey: payload.idempotencyKey,
          recipientEmail: payload.to,
          template: payload.template,
          provider: "webhook",
          status: "failed",
          errorMessage: `HTTP ${res.status}`,
        });
        return { sent: false, provider: "webhook", error: `Webhook rejected (${res.status}).` };
      }
      await recordDelivery({
        idempotencyKey: payload.idempotencyKey,
        recipientEmail: payload.to,
        template: payload.template,
        provider: "webhook",
        status: "sent",
      });
      return { sent: true, provider: "webhook" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Webhook error";
      return { sent: false, provider: "webhook", error: msg };
    }
  }

  return { sent: false, provider: "none" };
}

function wrapHtml(title: string, bodyHtml: string): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #171717; max-width: 560px; margin: 0 auto; padding: 24px;">
      <p style="font-size: 18px; font-weight: 600; color: #568203; margin: 0 0 16px;">${escapeHtml(title)}</p>
      ${bodyHtml}
      <p style="font-size: 12px; color: #676767; margin: 28px 0 0; border-top: 1px solid #E5E5E5; padding-top: 14px;">
        WeLingo · One conversation. Many languages.
      </p>
    </div>
  `.trim();
}

export async function sendBusinessInquiryConfirmation(params: {
  inquiryId: string;
  fullName: string;
  companyName: string;
  workEmail: string;
  employeeEstimate: string;
}): Promise<EmailSendResult> {
  const safeName = escapeHtml(params.fullName);
  const safeCompany = escapeHtml(params.companyName);
  const safeSize = escapeHtml(params.employeeEstimate);
  const subject = `We received your WeLingo Business inquiry — ${params.companyName}`;
  const text = `Hello ${params.fullName},\n\nThank you for contacting WeLingo Business regarding ${params.companyName} (${params.employeeEstimate}). WeLingo Business offers custom pricing for shared company minutes, employee access, branded QR codes, and customer communication. Our sales team will reach out shortly.\n\n— WeLingo`;

  return dispatchEmail({
    to: params.workEmail,
    subject,
    text,
    html: wrapHtml(
      "WeLingo Business",
      `<p style="font-size:15px;line-height:1.6;">Hello ${safeName},</p>
       <p style="font-size:15px;line-height:1.6;">Thank you for contacting WeLingo Business for <strong>${safeCompany}</strong> (${safeSize}).</p>
       <p style="font-size:15px;line-height:1.6;">Our team is reviewing your request for custom pricing, shared minutes, and branded business QR codes and will follow up soon.</p>`
    ),
    template: "business_inquiry_confirmation",
    idempotencyKey: `biz-inq:${params.inquiryId}`,
  });
}

export async function sendEarlyAccessConfirmation(params: {
  registrationId: string;
  fullName: string;
  email: string;
}): Promise<EmailSendResult> {
  const greeting = params.fullName ? `Hello ${params.fullName},` : "Hello,";
  const subject = "You're registered for WeLingo early access";
  const text = `${greeting}\n\nYour WeLingo early-access registration is confirmed. Registration is free. Purchased translation minutes and Personal subscriptions will become available once commercial launch is authorized.\n\n— WeLingo`;

  return dispatchEmail({
    to: params.email,
    subject,
    text,
    html: wrapHtml(
      "WeLingo Early Access",
      `<p style="font-size:15px;line-height:1.6;">${escapeHtml(greeting)}</p>
       <p style="font-size:15px;line-height:1.6;">Your early-access registration is confirmed. Registration is free; translation requires purchased minutes or an active plan once commercial launch is authorized.</p>`
    ),
    template: "early_access_confirmation",
    idempotencyKey: `early-access:${params.registrationId}`,
  });
}

export async function sendPaymentReceipt(params: {
  paymentId: string;
  email: string;
  fullName: string;
  amountUsd: number;
  minutesCredited: number;
  description: string;
}): Promise<EmailSendResult> {
  const subject = `WeLingo payment receipt — $${params.amountUsd.toFixed(2)}`;
  const text = `Hello ${params.fullName || "there"},\n\nYour payment of $${params.amountUsd.toFixed(
    2
  )} has been confirmed (${params.description}). ${params.minutesCredited} translation minutes have been credited to your WeLingo wallet.\n\nReference: ${params.paymentId}\n\n— WeLingo`;

  return dispatchEmail({
    to: params.email,
    subject,
    text,
    html: wrapHtml(
      "Payment Receipt",
      `<p style="font-size:15px;line-height:1.6;">Hello ${escapeHtml(params.fullName || "there")},</p>
       <p style="font-size:15px;line-height:1.6;">Your payment of <strong>$${params.amountUsd.toFixed(
         2
       )}</strong> is confirmed. <strong>${params.minutesCredited} translation minutes</strong> have been added to your wallet.</p>
       <p style="font-size:13px;color:#676767;">Item: ${escapeHtml(params.description)} · Ref: ${escapeHtml(params.paymentId)}</p>`
    ),
    template: "payment_receipt",
    idempotencyKey: `receipt:${params.paymentId}`,
  });
}

export async function sendSubscriptionNotification(params: {
  eventId: string;
  email: string;
  fullName: string;
  planName: string;
  action: "activated" | "renewed" | "cancelled";
}): Promise<EmailSendResult> {
  const subject = `WeLingo ${params.planName} subscription ${params.action}`;
  const text = `Hello ${params.fullName || "there"},\n\nYour WeLingo ${params.planName} subscription has been ${params.action}.\n\n— WeLingo`;

  return dispatchEmail({
    to: params.email,
    subject,
    text,
    html: wrapHtml(
      "Subscription Update",
      `<p style="font-size:15px;line-height:1.6;">Hello ${escapeHtml(params.fullName || "there")},</p>
       <p style="font-size:15px;line-height:1.6;">Your <strong>WeLingo ${escapeHtml(
         params.planName
       )}</strong> subscription has been <strong>${escapeHtml(params.action)}</strong>.</p>`
    ),
    template: "subscription_notification",
    idempotencyKey: `sub:${params.action}:${params.eventId}`,
  });
}

export async function sendLowBalanceNotification(params: {
  userId: string;
  email: string;
  fullName: string;
  remainingMinutes: number;
  dayBucket: string;
}): Promise<EmailSendResult> {
  const subject = "Your WeLingo translation balance is running low";
  const text = `Hello ${params.fullName || "there"},\n\nYou have approximately ${params.remainingMinutes} translation minutes remaining in your WeLingo wallet. Top up Pay As You Go minutes ($3 minimum) or manage your subscription in Minutes.\n\n— WeLingo`;

  return dispatchEmail({
    to: params.email,
    subject,
    text,
    html: wrapHtml(
      "Low Translation Balance",
      `<p style="font-size:15px;line-height:1.6;">Hello ${escapeHtml(params.fullName || "there")},</p>
       <p style="font-size:15px;line-height:1.6;">You have approximately <strong>${params.remainingMinutes} minutes</strong> remaining in your WeLingo wallet.</p>`
    ),
    template: "low_balance_warning",
    idempotencyKey: `low-bal:${params.userId}:${params.dayBucket}`,
  });
}

export async function sendLaunchAnnouncement(params: {
  campaignId: string;
  email: string;
  fullName: string;
  marketingConsent: boolean;
  unsubscribed: boolean;
}): Promise<EmailSendResult> {
  if (!params.marketingConsent || params.unsubscribed) {
    return { sent: false, provider: "none", error: "Skipped due to consent/unsubscribe preference." };
  }
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://welingo.app";
  const subject = "WeLingo is now live";
  const text = `Hello ${params.fullName || "there"},\n\nWeLingo is now live. Sign in at ${appUrl}/login to purchase translation minutes or start a multilingual voice conversation.\n\n— WeLingo`;

  return dispatchEmail({
    to: params.email,
    subject,
    text,
    html: wrapHtml(
      "WeLingo Is Live",
      `<p style="font-size:15px;line-height:1.6;">Hello ${escapeHtml(params.fullName || "there")},</p>
       <p style="font-size:15px;line-height:1.6;">WeLingo is now open for commercial conversations. Visit <a href="${escapeHtml(
         appUrl
       )}/login">${escapeHtml(appUrl)}</a> to sign in and purchase translation minutes.</p>`
    ),
    template: "launch_announcement",
    idempotencyKey: `launch:${params.campaignId}:${params.email.toLowerCase()}`,
  });
}

export function _resetLocalEmailForTesting() {
  localEmail.sentKeys.clear();
}
