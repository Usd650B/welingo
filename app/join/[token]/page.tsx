import { JoinView } from "../../../components/JoinView";
import { getPublicConfig } from "../../../lib/config";

export const dynamic = "force-dynamic";

export default async function JoinTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <JoinView token={token} config={getPublicConfig()} />;
}
