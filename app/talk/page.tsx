import { redirect } from "next/navigation";
import { HomeView } from "../../components/HomeView";
import { getPublicConfigAsync } from "../../lib/config";
import { hasSupabaseServer } from "../../lib/profile-server";
import { getServerAuthenticatedProfile } from "../../lib/server-session";

export const dynamic = "force-dynamic";

export default async function TalkPage() {
  const config = await getPublicConfigAsync();

  // Server-side protection when Supabase Auth is configured
  if (hasSupabaseServer()) {
    const profile = await getServerAuthenticatedProfile();
    if (!profile || profile.isGuest) {
      redirect("/login?next=/talk");
    }
  }

  if (config.appMode === "PRELAUNCH") {
    redirect("/early-access");
  }

  return <HomeView config={config} />;
}
