import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LandingPage } from "../components/landing/LandingPage";
import { getPublicConfigAsync } from "../lib/config";
import { getServerAuthenticatedProfile } from "../lib/server-session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "WeLingo · Different languages. No barriers.",
  description:
    "Speak your language. Hear theirs in yours. Real-time multilingual voice communication through a simple QR code—using your own smartphone and ordinary earphones.",
};

type HomePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  // If Supabase ever falls back to Site URL `/` for an OAuth or magic-link
  // callback, forward the auth params immediately to `/auth/callback`.
  const authCode = firstParam(params.code);
  const tokenHash = firstParam(params.token_hash);
  const authError = firstParam(params.error);
  if (authCode || tokenHash || authError) {
    const forward = new URLSearchParams();
    for (const key of [
      "code",
      "token_hash",
      "type",
      "next",
      "intent",
      "error",
      "error_description",
    ]) {
      const val = firstParam(params[key]);
      if (val) forward.set(key, val);
    }
    const target =
      firstParam(params.type) === "recovery"
        ? "/auth/reset-password"
        : "/auth/callback";
    redirect(`${target}?${forward.toString()}`);
  }

  const [config, profile] = await Promise.all([
    getPublicConfigAsync(),
    getServerAuthenticatedProfile().catch(() => null),
  ]);
  const signedInUser =
    profile && !profile.isGuest
      ? {
          firstName: profile.firstName || "Account",
          avatarUrl: profile.avatarUrl,
        }
      : null;

  return <LandingPage config={config} signedInUser={signedInUser} />;
}
