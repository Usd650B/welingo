import { z } from "zod";
import { handleRoom } from "../../../lib/rooms-server";
import { RoomError } from "../../../lib/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ActionEnvelope = z.object({ action: z.string().min(1).max(32) }).passthrough();

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  try {
    const origin = request.headers.get("origin");
    if (origin) {
      const reqUrl = new URL(request.url);
      const allowedOrigins = new Set<string>([reqUrl.origin]);
      const forwardedHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
      const forwardedProto =
        request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
        reqUrl.protocol.replace(":", "");
      if (forwardedHost) {
        allowedOrigins.add(`${forwardedProto}://${forwardedHost}`);
      }
      const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
      if (configuredOrigin) {
        allowedOrigins.add(configuredOrigin);
      }
      if (!allowedOrigins.has(origin)) {
        throw new RoomError("Invalid request origin.", 403);
      }
    }

    if (!request.headers.get("content-type")?.includes("application/json")) {
      throw new RoomError("JSON body required.", 415);
    }

    const reader = request.body?.getReader();
    if (!reader) throw new RoomError("Missing request body.");

    let length = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 8192) {
        await reader.cancel();
        throw new RoomError("Request too large.", 413);
      }
      chunks.push(value);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new RoomError("Invalid JSON.");
    }

    const parsed = ActionEnvelope.safeParse(raw);
    if (!parsed.success) {
      throw new RoomError("Room action required.");
    }

    const result = await handleRoom(request, parsed.data);
    if (result.cookie) headers.set("Set-Cookie", result.cookie);
    return Response.json(result.body, { headers });
  } catch (error) {
    const known = error instanceof RoomError;
    return Response.json(
      {
        error: known
          ? error.message
          : "Room service unavailable. Check your network connection and service configuration.",
        ...(known && error.code ? { code: error.code } : {}),
        ...(known && error.activeRoomId ? { activeRoomId: error.activeRoomId } : {}),
      },
      { status: known ? error.status : 503, headers }
    );
  }
}
