import { redirect } from "next/navigation";
import { MinutesView } from "../../components/MinutesView";
import { hasSupabaseServer } from "../../lib/profile-server";
import { getServerAuthenticatedProfile } from "../../lib/server-session";

export const dynamic = "force-dynamic";

export default async function MinutesPage() {
  if (hasSupabaseServer()) {
    const profile = await getServerAuthenticatedProfile();
    if (!profile || profile.isGuest) {
      redirect("/login?next=/minutes");
    }
  }
  return <MinutesView />;
}
