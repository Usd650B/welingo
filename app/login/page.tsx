import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginView } from "../../components/LoginView";
import { getAuthProviderStatus } from "../../lib/auth-providers";
import { getPublicConfigAsync } from "../../lib/config";
import { getServerAuthenticatedProfile } from "../../lib/server-session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in or register for free on WeLingo. Set your language once and start communicating across languages.",
};

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function safeDestination(next: string, fallback: string): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\") ||
    next.startsWith("/login") ||
    next.startsWith("/auth/")
  ) {
    return fallback;
  }
  return next;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const [config, params, profile, providers] = await Promise.all([
    getPublicConfigAsync(),
    searchParams,
    getServerAuthenticatedProfile(),
    getAuthProviderStatus(),
  ]);

  if (profile && !profile.isGuest) {
    const intent = firstParam(params.intent);
    const next = firstParam(params.next);
    const fallback =
      config.appMode === "PRELAUNCH" || intent === "early-access"
        ? "/early-access"
        : "/talk";
    redirect(
      config.appMode === "PRELAUNCH"
        ? "/early-access"
        : safeDestination(next, fallback)
    );
  }

  return <LoginView config={config} providers={providers} />;
}
