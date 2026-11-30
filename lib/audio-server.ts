import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  type ParticipantInfo,
} from "livekit-server-sdk";

type AudioRoom = {
  id: string;
  active: string | null;
  state: string;
  revision: number;
  turnId: string | null;
  members: {
    id: string;
    speaking: string;
    listening: string;
    status: string;
    muted?: boolean;
  }[];
};

function credentials() {
  const {
    LIVEKIT_URL: url,
    LIVEKIT_API_KEY: key,
    LIVEKIT_API_SECRET: secret,
  } = process.env;
  if (!url || !key || !secret) {
    if (process.env.WELINGO_MODE === "live" || url || key || secret) {
      throw new Error(
        "Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET together."
      );
    }
    return null;
  }
  return { url, key, secret };
}

async function workerState(room: AudioRoom) {
  const { WORKER_URL: url, WORKER_AUTH_SECRET: secret } = process.env;
  if (!url || !secret) {
    throw new Error(
      "Live translation requires WORKER_URL and WORKER_AUTH_SECRET."
    );
  }
  const res = await fetch(new URL("/rooms/sync", url), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ roomId: room.id }),
    signal: AbortSignal.timeout(6500),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(
      "Translation worker unavailable. Check worker logs and AI provider configuration."
    );
  }
  return (await res.json()) as { drained: boolean };
}

export async function createAudioToken(room: AudioRoom, id: string) {
  const config = credentials();
  const mode = process.env.WELINGO_MODE === "live" ? "live" : "demo";
  if (!config) return { token: null, url: null, mode };
  if (mode === "live") await workerState(room);
  const token = new AccessToken(config.key, config.secret, {
    identity: id,
    ttl: "2m",
  });
  token.addGrant({
    room: room.id,
    roomJoin: true,
    canSubscribe: true,
    canPublish: false,
    canPublishData: false,
  });
  return { url: config.url, token: await token.toJwt(), mode };
}

export async function syncAudioPermissions(room: AudioRoom): Promise<boolean> {
  const config = credentials();
  if (!config) return room.state === "DRAINING_TRANSLATION";

  const svc = new RoomServiceClient(
    config.url.replace(/^ws/, "http"),
    config.key,
    config.secret
  );

  let peers: ParticipantInfo[];
  try {
    peers = await svc.listParticipants(room.id);
  } catch (e) {
    if ((e as { code?: string }).code !== "not_found") throw e;
    peers = [];
  }

  const speaker = room.state === "SPEAKING" ? room.active : null;
  const people = peers.filter((p) => p.identity !== "welingo-translator");

  const permission = (canPublish: boolean) => ({
    canSubscribe: true,
    canPublish,
    canPublishData: false,
    canPublishSources: canPublish ? [TrackSource.MICROPHONE] : [],
  });

  // Revoke publishing permission from anyone who is not the authorized active speaker
  await Promise.all(
    people
      .filter(
        (p) =>
          (p.identity !== speaker ||
            Boolean(room.members.find((m) => m.id === p.identity)?.muted)) &&
          p.permission?.canPublish
      )
      .map((p) =>
        svc.updateParticipant(room.id, p.identity, {
          permission: permission(false),
        })
      )
  );

  const allowed = new Set(
    room.members
      .filter(
        (m) =>
          !["left", "removed", "rejected", "pending", "disconnected"].includes(
            m.status.toLowerCase()
          )
      )
      .map((m) => m.id)
  );

  await Promise.all(
    people
      .filter((p) => !allowed.has(p.identity) || room.state === "ENDED")
      .map((p) => svc.removeParticipant(room.id, p.identity))
  );

  const next = people.find(
    (p) => p.identity === speaker && allowed.has(p.identity)
  );
  if (
    next &&
    !next.permission?.canPublish &&
    !room.members.find((m) => m.id === speaker)?.muted
  ) {
    await svc.updateParticipant(room.id, next.identity, {
      permission: permission(true),
    });
  }

  const result =
    process.env.WELINGO_MODE === "live"
      ? await workerState(room)
      : { drained: true };
  return room.state === "DRAINING_TRANSLATION" && result.drained;
}
