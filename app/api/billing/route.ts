import { z } from "zod";
import {
  BUSINESS_OFFERING,
  PAYG_PACKAGES,
  PAYG_PLAN,
  PERSONAL_PLANS,
} from "../../../lib/billing";
import { loadAppSettings } from "../../../lib/config";
import { getPaymentProviderName, validateServerEnv } from "../../../lib/env";
import { arePaymentsEnabled, isAuthorizedTesterEmail, isTestingMode } from "../../../lib/app-mode";
import { listUserPayments } from "../../../lib/payments-server";
import {
  cancelUserSubscription,
  getUserProfile,
  getWalletTransactions,
  hasSupabaseServer,
  resolveIdentity,
} from "../../../lib/profile-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BillingManageSchema = z.object({
  action: z.literal("cancel_subscription"),
});

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);
    const [profile, transactions, payments, settings] = await Promise.all([
      getUserProfile(identity.id),
      getWalletTransactions(identity.id),
      listUserPayments(identity.id),
      loadAppSettings(),
    ]);
    const env = validateServerEnv();
    const testingMode = isTestingMode();

    return Response.json(
      {
        profile,
        testingMode,
        testerAccess: testingMode && isAuthorizedTesterEmail(profile.email),
        transactions,
        payments,
        plans: PERSONAL_PLANS,
        payg: PAYG_PLAN,
        paygPackages: PAYG_PACKAGES,
        business: BUSINESS_OFFERING,
        appMode: settings.appMode,
        launchStage: settings.appMode === "PRELAUNCH" ? "prelaunch" : "live",
        paymentProvider: getPaymentProviderName(),
        paymentsConfigured: env.payments.configured,
        paymentsEnabled: arePaymentsEnabled() && env.payments.configured,
        liveBillingConfigured:
          env.payments.configured && getPaymentProviderName() !== "sandbox",
      },
      { headers }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Billing unavailable.";
    const status = msg.includes("Authentication required") ? 401 : 503;
    return Response.json({ error: msg }, { status, headers });
  }
}

/**
 * Direct client wallet crediting is strictly disallowed (Section 15).
 * All purchases and plan upgrades must initiate a server checkout via
 * POST /api/payments/checkout and are credited ONLY via verified webhooks.
 * This endpoint handles subscription cancellation only.
 */
export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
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

    const parsed = BillingManageSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return Response.json(
        {
          error:
            "Wallet balances cannot be modified directly. Initiate a payment checkout via /api/payments/checkout.",
        },
        { status: 400, headers }
      );
    }

    const profile = await cancelUserSubscription(identity.id);
    const transactions = await getWalletTransactions(identity.id);
    return Response.json({ profile, transactions }, { headers });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Could not update subscription.";
    const status = msg.includes("Authentication required") ? 401 : 400;
    return Response.json({ error: msg }, { status, headers });
  }
}
