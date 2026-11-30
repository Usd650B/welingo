import { cookies } from "next/headers";
import { getProfileBySessionToken, type UserProfile } from "./profile-server";

export async function getServerAuthenticatedProfile(): Promise<UserProfile | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get("wl_guest")?.value;
  return getProfileBySessionToken(token);
}
