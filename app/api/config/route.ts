import { getPublicConfigAsync } from "../../../lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const config = await getPublicConfigAsync();
  return Response.json(config, {
    headers: { "Cache-Control": "no-store" },
  });
}
