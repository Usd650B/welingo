export type DeploymentMode = "production";

export function getDeploymentMode(): DeploymentMode {
  return "production";
}

export function arePaymentsEnabled(): boolean {
  return (
    process.env.PAYMENTS_ENABLED?.trim().toLowerCase() === "true"
  );
}
