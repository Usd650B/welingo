import { z } from "zod";
import { audioMembership } from "../../../../lib/rooms-server";
import { createAudioToken } from "../../../../lib/audio-server";
import { RoomError } from "../../../../lib/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AudioTokenSchema = z.object({
  roomId: z.string().uuid(),
});

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const raw = await request.text();
    if (raw.length > 512) {
      return Response.json({ error: "Request too large." }, { status: 413, headers });
    }
    const parsed = AudioTokenSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return Response.json({ error: "Invalid room ID." }, { status: 400, headers });
    }
    const { id, room } = await audioMembership(request, parsed.data.roomId);
    const token = await createAudioToken(room, id);
    return Response.json(token, { headers });
  } catch (err) {
    const status = err instanceof RoomError ? err.status : 400;
    return Response.json(
      { error: err instanceof Error ? err.message : "Audio service unavailable." },
      { status, headers }
    );
  }
}
