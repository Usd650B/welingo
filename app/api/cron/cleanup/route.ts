import { timingSafeEqual } from "node:crypto";
import {
  cleanupExpiredStateInDb,
  releaseExpiredReservations,
} from "../../../../lib/profile-server";
import { sweepExpiredRoomsLocal } from "../../../../lib/rooms-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const auth = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(auth), Buffer.from(expected));
}

export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) {
    return Response.json(
      { error: "Cron authorization required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  const dbCleanup = await cleanupExpiredStateInDb();
  const localRooms = sweepExpiredRoomsLocal();
  const localReservations = releaseExpiredReservations();
  return Response.json(
    {
      ok: true,
      sweptRooms: dbCleanup.sweptRooms + localRooms,
      sweptSessions: dbCleanup.sweptSessions,
      releasedReservations: dbCleanup.releasedReservations + localReservations,
      sweptWindows: dbCleanup.sweptWindows,
      sweptLeases: dbCleanup.sweptLeases,
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(request: Request) {
  return POST(request);
}
