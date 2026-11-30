import { redirect } from "next/navigation";
import { SettingsView } from "../../components/SettingsView";
import { getPublicConfigAsync } from "../../lib/config";
import { hasSupabaseServer } from "../../lib/profile-server";
import { getServerAuthenticatedProfile } from "../../lib/server-session";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  if (hasSupabaseServer()) {
    const profile = await getServerAuthenticatedProfile();
    if (!profile || profile.isGuest) {
      redirect("/login?next=/settings");
    }
  }
  const config = await getPublicConfigAsync();
  return <SettingsView config={config} />;
}
