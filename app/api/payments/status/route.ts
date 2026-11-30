import { getPaymentById } from "../../../../lib/payments-server";
import {
  getUserProfile,
  hasSupabaseServer,
  resolveIdentity,
} from "../../../../lib/profile-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const identity = await resolveIdentity(request, {
      allowGuestFallback: !hasSupabaseServer(),
    });
    if (identity.cookie) headers.set("Set-Cookie", identity.cookie);

    const url = new URL(request.url);
    const paymentId = url.searchParams.get("paymentId") || "";
    if (!paymentId) {
      return Response.json(
        { error: "Missing paymentId." },
        { status: 400, headers }
      );
    }

    const payment = await getPaymentById(paymentId);
    if (!payment || payment.userId !== identity.id) {
      return Response.json(
        { error: "Payment not found." },
        { status: 404, headers }
      );
    }

    const profile = await getUserProfile(identity.id);
    return Response.json({ payment, profile }, { headers });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Could not check payment status.";
    const status = msg.includes("Authentication required") ? 401 : 500;
    return Response.json({ error: msg }, { status, headers });
  }
}
