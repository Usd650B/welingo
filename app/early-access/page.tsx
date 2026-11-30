import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EarlyAccessDashboardView } from "../../components/EarlyAccessDashboardView";
import { getPublicConfig } from "../../lib/config";
import { hasSupabaseServer } from "../../lib/profile-server";
import { getServerAuthenticatedProfile } from "../../lib/server-session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Early Access",
  description: "Your WeLingo early-access registration status and launch schedule.",
};

export default async function EarlyAccessPage() {
  if (hasSupabaseServer()) {
    const profile = await getServerAuthenticatedProfile();
    if (!profile || profile.isGuest) {
      redirect("/login?intent=early-access&next=/early-access");
    }
  }
  return <EarlyAccessDashboardView config={getPublicConfig()} />;
}
