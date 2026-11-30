export type DeploymentMode = "testing" | "production";

export function getDeploymentMode(): DeploymentMode {
  return process.env.APP_MODE?.trim().toLowerCase() === "testing"
    ? "testing"
    : "production";
}

export function isTestingMode(): boolean {
  return getDeploymentMode() === "testing";
}

export function arePaymentsEnabled(): boolean {
  return (
    getDeploymentMode() === "production" &&
    process.env.PAYMENTS_ENABLED?.trim().toLowerCase() === "true"
  );
}

export function getTestConversationMaxMinutes(): number {
  const configured = Number(process.env.TEST_CONVERSATION_MAX_MINUTES ?? 5);
  if (!Number.isInteger(configured) || configured < 1) return 5;
  return Math.min(configured, 5);
}

export function isAuthorizedTesterEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowlist = [
    process.env.APP_TESTER_EMAILS,
    process.env.ADMIN_EMAILS,
  ]
    .filter(Boolean)
    .join(",")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  return allowlist.includes(email.trim().toLowerCase());
}
