import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  createRoom,
  transition,
  completeDrain,
  maintain,
  getRoomPreview,
  resolveTranslationPayer,
  fail,
  type Room,
  type Input,
} from "./rooms";
import {
  consumeTranslationSeconds,
  getUserProfile,
  hasSupabaseServer,
  recordTranslationError,
  recordTesterTranslationUsage,
  releaseExpiredReservations,
  reserveTranslationSeconds,
  resolveIdentity,
  updateUserProfile,
} from "./profile-server";
import { loadAppSettings } from "./config";
import { syncAudioPermissions, createAudioToken } from "./audio-server";
import { isLanguageCode } from "./languages";
import {
  getTestConversationMaxMinutes,
  isAuthorizedTesterEmail,
  isTestingMode,
} from "./app-mode";

type Row = {
  id: string;
  revision: number;
  document: Room;
  token_hash: string | null;
  code_hash: string | null;
  expires_at: string;
};

type LocalRoomStore = {
  rows: Map<string, Row>;
  rates: Map<string, { n: number; until: number }>;
};

const scope = globalThis as typeof globalThis & { welRoomsV2?: LocalRoomStore };
const local: LocalRoomStore = (scope.welRoomsV2 ??= {
  rows: new Map(),
  rates: new Map(),
});

const DAY_MS = 86_400_000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const rand = (n: number) => randomBytes(n).toString("base64url");
const clone = <T,>(v: T): T => structuredClone(v);

function envConfig() {
  return {
    db: process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, ""),
    role: process.env.SUPABASE_SERVICE_ROLE_KEY,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    live: process.env.WELINGO_MODE === "live",
  };
}

function assertLocalAllowed() {
  const { db, role, anon, live } = envConfig();
  if (process.env.VERCEL || live || db || role || anon) {
    fail(
      "Configure Supabase URL, anonymous key, and service role key for this deployment.",
      503
    );
  }
}

async function rest(path: string, method = "GET", body?: unknown) {
  const { db, role } = envConfig();
  const res = await fetch(`${db}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: role!,
      Authorization: `Bearer ${role!}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) fail("Conversation storage is unavailable.", 503);
  return res.json();
}

export async function checkRateLimit(key: string, max: number, windowMs = 60_000) {
  const { db, role } = envConfig();
  if (db && role) {
    const ok = await rest("rpc/room_quota", "POST", {
      counter_key: hash(key),
      ceiling: max,
    });
    if (!ok) fail("Too many requests. Please try again in a moment.", 429);
    return;
  }
  const now = Date.now();
  const old = local.rates.get(key);
  if (old && old.until > now) {
    if (++old.n > max) {
      fail("Too many requests. Please try again in a moment.", 429);
    }
  } else {
    local.rates.set(key, { n: 1, until: now + windowMs });
  }
  if (local.rates.size > 2048) {
    for (const [k, s] of local.rates) {
      if (s.until <= now) local.rates.delete(k);
    }
  }
}

export function sweepExpiredRoomsLocal(): number {
  const now = Date.now();
  let swept = 0;
  for (const [key, r] of local.rows) {
    if (Date.parse(r.expires_at) + DAY_MS <= now) {
      local.rows.delete(key);
      swept++;
    }
  }
  releaseExpiredReservations(now);
  return swept;
}

export async function listActiveRoomsMetadataForAdmin(): Promise<
  {
    id: string;
    mode: string;
    state: string;
    participantCount: number;
    limit: number;
    createdAt: string;
  }[]
> {
  const now = Date.now();
  const { db, role } = envConfig();
  const rows: Row[] =
    db && role
      ? ((await rest(
          `rooms?expires_at=gt.${encodeURIComponent(
            new Date(now).toISOString()
          )}&order=created_at.desc&limit=50`
        ).catch(() => [])) as Row[])
      : [...local.rows.values()];

  return rows
    .map((r) => {
      const doc = clone(r.document);
      maintain(doc, now);
      return {
        id: doc.id,
        mode: doc.mode,
        state: doc.state,
        participantCount: doc.members.filter((m) => m.status === "joined")
          .length,
        limit: doc.limit,
        createdAt: new Date(doc.created).toISOString(),
      };
    })
    .filter((r) => r.state !== "ENDED");
}

function clientAddress(req: Request): string {
  return process.env.VERCEL
    ? (req.headers.get("x-vercel-forwarded-for") ?? "unknown")
    : "local";
}

async function loadRow(id: string): Promise<Row> {
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) {
    fail("Invalid conversation link.");
  }
  const { db, role } = envConfig();
  const row =
    db && role ? (await rest(`rooms?id=eq.${id}`))[0] : local.rows.get(id);
  if (!row) fail("Conversation not found.", 404);
  return clone(row);
}

async function findUserActiveRoom(
  userId: string,
  excludeRoomId?: string
): Promise<string | null> {
  const now = Date.now();
  const { db, role } = envConfig();
  if (db && role) {
    // Query indexed `room_members` for this exact user instead of scanning a capped rooms slice
    const memberships = (await rest(
      `room_members?select=room_id&user_id=eq.${encodeURIComponent(
        userId
      )}&status=eq.joined&limit=20`
    ).catch(() => [])) as { room_id: string }[];
    if (memberships.length === 0) return null;
    const candidateIds = memberships
      .map((m) => m.room_id)
      .filter((rid) => rid && rid !== excludeRoomId);
    if (candidateIds.length === 0) return null;
    const inList = candidateIds.map((rid) => encodeURIComponent(rid)).join(",");
    const activeRows = (await rest(
      `rooms?id=in.(${inList})&expires_at=gt.${encodeURIComponent(
        new Date(now).toISOString()
      )}`
    ).catch(() => [])) as Row[];
    for (const r of activeRows) {
      if (r.id === excludeRoomId) continue;
      const doc = clone(r.document);
      maintain(doc, now);
      if (
        doc.state !== "ENDED" &&
        doc.members.some((m) => m.id === userId && m.status === "joined")
      ) {
        return r.id;
      }
    }
    return null;
  }

  for (const r of local.rows.values()) {
    if (r.id === excludeRoomId) continue;
    const doc = clone(r.document);
    maintain(doc, now);
    if (
      doc.state !== "ENDED" &&
      doc.members.some((m) => m.id === userId && m.status === "joined")
    ) {
      return r.id;
    }
  }
  return null;
}

async function lookupByInvite(token: unknown): Promise<Row> {
  if (typeof token !== "string" || !/^[-\w]{8,80}$/.test(token)) {
    fail("This invitation link is invalid or has expired.", 404);
  }
  const normalized = token.length === 8 ? token.toUpperCase() : token;
  const key = hash(normalized);
  const { db, role } = envConfig();
  const row =
    db && role
      ? (await rest(`rooms?or=(token_hash.eq.${key},code_hash.eq.${key})`))[0]
      : [...local.rows.values()].find(
          (x) => x.token_hash === key || x.code_hash === key
        );
  if (!row) fail("This invitation link is invalid or has expired.", 404);
  if (row.document.expires <= Date.now() || row.document.state === "ENDED") {
    fail("This conversation has ended.", 410);
  }
  return clone(row);
}

function generateInvite() {
  const invite = rand(16);
  const code = randomBytes(4).toString("hex").toUpperCase();
  return { invite, code };
}

async function writeRow(row: Row, previous: number | null): Promise<boolean> {
  row.revision = (previous ?? -1) + 1;
  row.document.revision = row.revision;
  const { db, role } = envConfig();
  if (db && role) {
    const saved = await rest(
      previous === null
        ? "rooms"
        : `rooms?id=eq.${row.id}&revision=eq.${previous}`,
      previous === null ? "POST" : "PATCH",
      row
    );
    return saved.length > 0;
  }
  assertLocalAllowed();
  const current = local.rows.get(row.id);
  if (previous === null ? Boolean(current) : current?.revision !== previous) {
    return false;
  }
  local.rows.set(row.id, clone(row));
  return true;
}

export async function audioMembership(req: Request, roomId: string) {
  const { id } = await resolveIdentity(req);
  const { document: room } = await loadRow(roomId);
  maintain(room);
  if (
    room.state === "ENDED" ||
    !room.members.some((x) => x.id === id && x.status === "joined")
  ) {
    fail("Active membership required.", 403);
  }
  return { id, room };
}

const activeReconciles = new Set<string>();

async function reconcileMedia(roomId: string) {
  const ticket = randomUUID();
  const { db, role } = envConfig();
  if (db && role) {
    const claimed = await rest("rpc/room_media_lease", "POST", {
      target: roomId,
      ticket,
    });
    if (!claimed) return;
  } else {
    if (activeReconciles.has(roomId)) return;
    activeReconciles.add(roomId);
  }

  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const latest = await loadRow(roomId);
      const r = latest.document;
      maintain(r);
      const drained = await syncAudioPermissions(r);
      if (drained && r.state === "DRAINING_TRANSLATION") {
        const revision = latest.revision;
        completeDrain(r, r.turnId);
        await writeRow(latest, revision);
        continue;
      }
      const next = (await loadRow(roomId)).document;
      if (
        r.state === next.state &&
        r.active === next.active &&
        r.turnId === next.turnId &&
        r.members.map((m) => `${m.status}:${m.muted}`).join() ===
          next.members.map((m) => `${m.status}:${m.muted}`).join()
      ) {
        break;
      }
    }
  } finally {
    if (db && role) {
      await rest(
        `media_leases?room_id=eq.${roomId}&owner=eq.${ticket}`,
        "DELETE"
      );
    } else {
      activeReconciles.delete(roomId);
    }
  }
}

function verifyWorkerAuth(req: Request) {
  const secret = process.env.WORKER_AUTH_SECRET ?? "";
  const provided = req.headers.get("authorization") ?? "";
  if (
    !secret ||
    !timingSafeEqual(
      Buffer.from(hash(`Bearer ${secret}`)),
      Buffer.from(hash(provided))
    )
  ) {
    fail("Worker authorization required.", 403);
  }
}

export async function handleRoom(req: Request, input: Input) {
  sweepExpiredRoomsLocal();
  const { db, role, anon, live } = envConfig();
  if (!db || !role || !anon) assertLocalAllowed();

  const roomId = String(input.roomId ?? "");

  if (input.action === "workerState") {
    verifyWorkerAuth(req);
    const [{ document: room }, settings] = await Promise.all([
      loadRow(roomId),
      loadAppSettings(),
    ]);
    maintain(room);
    return {
      body: {
        room,
        emergencyShutdown: settings.emergencyTranslationShutdown,
        engineSettings: {
          enabledModels: settings.enabledModels,
          fallbackEnabled: settings.fallbackEnabled,
          disabledDirections: settings.disabledDirections,
          enabledLanguages: settings.enabledLanguages,
          validatedFallbackLanguages: settings.validatedFallbackLanguages,
          maxConcurrentSessions: settings.maxConcurrentSessions,
        },
      },
    };
  }

  if (input.action === "workerReserve") {
    verifyWorkerAuth(req);
    const row = await loadRow(roomId);
    const expiresAt = Date.parse(row.expires_at);
    if (
      row.document.state === "ENDED" ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    ) {
      return {
        body: { allowed: false, fundedListeners: [], unfundedListeners: [] },
      };
    }
    const turnId = String(input.turnId ?? row.document.turnId ?? randomUUID());
    const speakerId = String(
      input.speakerId ?? row.document.active ?? row.document.host
    );
    const listenerIds = Array.isArray(input.listenerIds)
      ? input.listenerIds.map(String)
      : row.document.members
          .filter(
            (m) => m.status === "joined" && m.id !== speakerId
          )
          .map((m) => m.id);
    const reserveSeconds = Number(input.reserveSeconds ?? 30);

    const fundedListeners: string[] = [];
    const unfundedListeners: string[] = [];

    if (isTestingMode()) {
      const speaker = row.document.members.find(
        (member) => member.id === speakerId && member.status === "joined"
      );
      const speakerProfile = speaker
        ? await getUserProfile(speakerId)
        : null;
      if (
        !speaker ||
        speakerProfile?.accountStatus !== "active" ||
        !isAuthorizedTesterEmail(speakerProfile.email)
      ) {
        return {
          body: {
            allowed: false,
            fundedListeners,
            unfundedListeners: listenerIds,
          },
        };
      }

      for (const listenerId of listenerIds) {
        const listener = row.document.members.find(
          (member) => member.id === listenerId && member.status === "joined"
        );
        const listenerProfile = listener
          ? await getUserProfile(listenerId)
          : null;
        if (listenerProfile?.accountStatus === "active" &&
            isAuthorizedTesterEmail(listenerProfile.email)) {
          fundedListeners.push(listenerId);
        } else {
          unfundedListeners.push(listenerId);
        }
      }
      return {
        body: {
          allowed: fundedListeners.length > 0,
          fundedListeners,
          unfundedListeners,
        },
      };
    }

    for (const listenerId of listenerIds) {
      const payer = resolveTranslationPayer(row.document, listenerId);
      if (!payer.payerId || !payer.funded) {
        unfundedListeners.push(listenerId);
        continue;
      }
      const res = await reserveTranslationSeconds({
        payerUserId: payer.payerId,
        roomId,
        turnId,
        listenerUserId: listenerId,
        reserveSeconds,
      });
      if (res.allowed) {
        fundedListeners.push(listenerId);
      } else {
        unfundedListeners.push(listenerId);
      }
    }

    return {
      body: {
        allowed: fundedListeners.length > 0,
        fundedListeners,
        unfundedListeners,
      },
    };
  }

  if (input.action === "workerError") {
    verifyWorkerAuth(req);
    recordTranslationError(
      roomId,
      String(input.code ?? "TRANSLATION_ERROR"),
      String(input.message ?? "Worker reported a translation pipeline error.")
    );
    return { body: { recorded: true } };
  }

  if (input.action === "workerUsage") {
    verifyWorkerAuth(req);
    const activeSeconds = Number(input.activeSpeechSeconds ?? 0);
    const streams = Number(input.distinctTranslatedStreams ?? 0);
    const idempotencyKey =
      typeof input.idempotencyKey === "string" && input.idempotencyKey.trim()
        ? input.idempotencyKey.trim().slice(0, 128)
        : undefined;
    const turnId =
      typeof input.turnId === "string" ? input.turnId : undefined;

    const row = await loadRow(roomId);
    const speakerId =
      typeof input.speakerId === "string" && input.speakerId
        ? input.speakerId
        : (row.document.active ?? row.document.host);
    const listenerId =
      typeof input.listenerId === "string" && input.listenerId
        ? input.listenerId
        : undefined;

    const sourceLanguage =
      typeof input.sourceLanguage === "string" ? input.sourceLanguage : undefined;
    const targetLanguage =
      typeof input.targetLanguage === "string" ? input.targetLanguage : undefined;
    const modelUsed =
      typeof input.modelUsed === "string" ? input.modelUsed : undefined;
    const providerSessionId =
      typeof input.providerSessionId === "string"
        ? input.providerSessionId
        : undefined;
    const providerAudioSeconds =
      typeof input.providerAudioSeconds === "number"
        ? input.providerAudioSeconds
        : undefined;
    const estimatedProviderCostUsd =
      typeof input.estimatedProviderCostUsd === "number"
        ? input.estimatedProviderCostUsd
        : undefined;
    const firstAudioLatencyMs =
      typeof input.firstAudioLatencyMs === "number"
        ? Math.round(input.firstAudioLatencyMs)
        : undefined;
    const totalLatencyMs =
      typeof input.totalLatencyMs === "number"
        ? Math.round(input.totalLatencyMs)
        : undefined;

    // Resolve valid funded payer: listener's own wallet or explicit sponsor/company wallet
    // (or speaker's wallet for backward-compatible single-call worker reports).
    if (isTestingMode()) {
      const memberIds = new Set(
        row.document.members
          .filter((member) => member.status === "joined")
          .map((member) => member.id)
      );
      const [speakerProfile, listenerProfile] = await Promise.all([
        getUserProfile(speakerId),
        listenerId ? getUserProfile(listenerId) : Promise.resolve(null),
      ]);
      if (
        !listenerId ||
        !memberIds.has(speakerId) ||
        !memberIds.has(listenerId) ||
        speakerProfile.accountStatus !== "active" ||
        listenerProfile?.accountStatus !== "active" ||
        !isAuthorizedTesterEmail(speakerProfile.email) ||
        !isAuthorizedTesterEmail(listenerProfile?.email)
      ) {
        return {
          body: {
            allowed: false,
            remainingSeconds: 0,
            billedSeconds: 0,
            estimatedProviderCostUsd: 0,
          },
        };
      }
      const usage = await recordTesterTranslationUsage({
        payerUserId: listenerId,
        roomId,
        speakerUserId: speakerId,
        listenerUserId: listenerId,
        activeSpeechSeconds: activeSeconds,
        distinctTranslatedStreams: streams,
        idempotencyKey:
          idempotencyKey ?? `${roomId}:${turnId ?? randomUUID()}:${listenerId}`,
        sourceLanguage,
        targetLanguage,
        modelUsed,
        providerSessionId,
        providerAudioSeconds,
        audioInputTokens:
          typeof input.audioInputTokens === "number"
            ? input.audioInputTokens
            : undefined,
        audioOutputTokens:
          typeof input.audioOutputTokens === "number"
            ? input.audioOutputTokens
            : undefined,
        textInputTokens:
          typeof input.textInputTokens === "number"
            ? input.textInputTokens
            : undefined,
        textOutputTokens:
          typeof input.textOutputTokens === "number"
            ? input.textOutputTokens
            : undefined,
        estimatedProviderCostUsd,
        firstAudioLatencyMs,
        totalLatencyMs,
        reconnected: Boolean(input.reconnected),
      });
      return {
        body: {
          allowed: true,
          remainingSeconds: 0,
          billedSeconds: 0,
          estimatedProviderCostUsd: usage.estimatedProviderCostUsd,
          deduplicated: usage.deduplicated,
          recorded: usage.recorded || usage.deduplicated,
        },
      };
    }

    const targetSubject = listenerId ?? speakerId;
    const payer = resolveTranslationPayer(row.document, targetSubject);
    if (!payer.payerId || !payer.funded) {
      return {
        body: {
          allowed: false,
          remainingSeconds: 0,
          billedSeconds: 0,
          estimatedProviderCostUsd: 0,
        },
      };
    }

    const usage = await consumeTranslationSeconds(
      payer.payerId,
      roomId,
      activeSeconds,
      streams,
      idempotencyKey,
      {
        turnId,
        listenerUserId: listenerId,
        sourceLanguage,
        targetLanguage,
        modelUsed,
        providerSessionId,
        providerAudioSeconds,
        audioInputTokens:
          typeof input.audioInputTokens === "number"
            ? input.audioInputTokens
            : undefined,
        audioOutputTokens:
          typeof input.audioOutputTokens === "number"
            ? input.audioOutputTokens
            : undefined,
        textInputTokens:
          typeof input.textInputTokens === "number"
            ? input.textInputTokens
            : undefined,
        textOutputTokens:
          typeof input.textOutputTokens === "number"
            ? input.textOutputTokens
            : undefined,
        estimatedProviderCostUsd,
        firstAudioLatencyMs,
        totalLatencyMs,
        reconnected: Boolean(input.reconnected),
      }
    );

    // Mirror updated payer balance onto the room document with optimistic-lock retries
    for (let retry = 0; retry < 4; retry++) {
      const latest = retry === 0 ? row : await loadRow(roomId);
      const payerMember = latest.document.members.find(
        (m) => m.id === payer.payerId
      );
      if (payerMember) {
        payerMember.walletSeconds = usage.remainingSeconds;
      }
      if (
        latest.document.sponsorUserId === payer.payerId ||
        latest.document.host === payer.payerId
      ) {
        latest.document.creatorRemainingSeconds = usage.remainingSeconds;
      }
      if (await writeRow(latest, latest.revision)) break;
    }
    return { body: usage };
  }

  const identity = await resolveIdentity(req);
  const { id, cookie, sessionHash } = identity;
  await checkRateLimit(`guest:${id}`, 300);
  const testingMode = isTestingMode();
  const currentProfile = testingMode ? await getUserProfile(id) : null;
  const testerAccess =
    testingMode && isAuthorizedTesterEmail(currentProfile?.email);
  if (testingMode && !testerAccess) {
    fail(
      "This MVP testing build is restricted to authorized tester accounts.",
      403,
      { code: "TESTER_ACCESS_REQUIRED" }
    );
  }
  if (currentProfile && currentProfile.accountStatus !== "active") {
    fail("Your account cannot access conversations right now.", 403);
  }

  if (input.action === "preview" || input.action === "join") {
    await checkRateLimit(`invite:${clientAddress(req)}`, 180);
  }

  if (input.action === "preview") {
    const { document: r } = await lookupByInvite(input.token);
    const preview = getRoomPreview(r);
    if (preview.state === "ENDED") fail("This conversation has ended.", 410);
    if (preview.isFull) {
      fail(
        preview.mode === "duo"
          ? "This conversation already has two people."
          : "This group conversation is full.",
        409
      );
    }
    return { cookie, body: preview };
  }

  if (input.action === "realtime") {
    const { document: r } = await loadRow(roomId);
    maintain(r);
    const member = r.members.find((m) => m.id === id && m.status === "joined");
    if (!member || r.state === "ENDED") {
      fail("Active membership required.", 403);
    }
    if (!sessionHash || !hasSupabaseServer()) {
      return { cookie, body: { accessToken: null, expiresAt: 0 } };
    }
    const path = `guest_sessions?session_hash=eq.${sessionHash}`;
    const [record] = await rest(path);
    if (!record) return { cookie, body: { accessToken: null, expiresAt: 0 } };
    if (record.token_expiry > Date.now() + 30_000) {
      return {
        cookie,
        body: {
          accessToken: record.access_token,
          expiresAt: Number(record.token_expiry),
        },
      };
    }
    const res = await fetch(`${db}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: anon!, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: record.refresh_token }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) fail("Connection refresh unavailable.", 503);
    const refreshed = await res.json();
    await rest(`${path}&token_expiry=eq.${record.token_expiry}`, "PATCH", {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      token_expiry: refreshed.expires_at * 1000,
    });
    return {
      cookie,
      body: {
        accessToken: refreshed.access_token,
        expiresAt: refreshed.expires_at * 1000,
      },
    };
  }

  // One-tap room creation reusing verified profile identity, language & plan capacity
  if (input.action === "create") {
    await checkRateLimit(`create:${id}`, 24);
    const settings = await loadAppSettings();

    if (
      settings.appMode === "MAINTENANCE" ||
      (settings.appMode === "PRELAUNCH" && !testingMode)
    ) {
      fail(
        settings.appMode === "MAINTENANCE"
          ? "WeLingo is undergoing brief maintenance. Please try again soon."
          : "Conversations open once commercial launch is authorized.",
        503,
        { code: "APP_MODE_RESTRICTED" }
      );
    }

    if (settings.emergencyTranslationShutdown) {
      fail("Translation is temporarily unavailable. Please try again shortly.", 503, {
        code: "TRANSLATION_SHUTDOWN",
      });
    }

    const profile = currentProfile ?? await getUserProfile(id);
    if (profile.accountStatus !== "active") {
      fail("Your account cannot start conversations right now.", 403);
    }

    // Prevent personal accounts from operating multiple simultaneous conversations
    if (profile.planId !== "business") {
      const existingActiveRoomId = await findUserActiveRoom(id);
      if (existingActiveRoomId) {
        fail(
          "You already have an active conversation. End it before starting a new one.",
          409,
          { code: "ACTIVE_CONVERSATION_EXISTS", activeRoomId: existingActiveRoomId }
        );
      }
    }

    const mode = input.mode === "group" ? "group" : "duo";

    // Pay As You Go supports one-to-one by default unless group access is enabled in app settings
    if (
      mode === "group" &&
      profile.planId === "payg" &&
      !settings.paygGroupEnabled &&
      live &&
      !testingMode
    ) {
      fail(
        "Group conversations require a Starter, Plus, Pro, or Business plan.",
        402,
        { code: "GROUP_PLAN_REQUIRED" }
      );
    }

    if (!testingMode && live && profile.availableSeconds <= 0) {
      fail(
        "Insufficient translation minutes. Add minutes or choose a plan to start talking.",
        402,
        { code: "INSUFFICIENT_BALANCE" }
      );
    }

    const language = isLanguageCode(input.language)
      ? input.language
      : (profile.preferredLanguage ?? "en");
    if (!profile.preferredLanguage && isLanguageCode(language)) {
      await updateUserProfile(id, { preferredLanguage: language });
    }

    const roomLimit =
      mode === "duo"
        ? 2
        : Math.max(4, profile.maxGroupParticipants);

    const room = createRoom(id, {
      mode,
      name:
        profile.displayName ||
        (typeof input.name === "string" ? input.name : "Host"),
      avatarUrl: profile.avatarUrl,
      language,
      voice: profile.voiceStyle,
      limit: roomLimit,
      expiresMinutes: testingMode
        ? Math.min(
            settings.maxConversationDurationMinutes,
            getTestConversationMaxMinutes()
          )
        : settings.maxConversationDurationMinutes,
      creatorRemainingSeconds: profile.availableSeconds,
      sponsorGuests: Boolean(input.sponsorGuests) && profile.availableSeconds > 0,
    });
    const secrets = generateInvite();
    await writeRow(
      {
        id: room.id,
        document: room,
        revision: 0,
        expires_at: new Date(room.expires).toISOString(),
        token_hash: hash(secrets.invite),
        code_hash: hash(secrets.code),
      },
      null
    );
    return { cookie, body: { room, me: id, ...secrets } };
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const row =
      input.action === "join"
        ? await lookupByInvite(input.token)
        : await loadRow(roomId);
    const room = row.document;
    const previous = row.revision;
    const oldState = room.state;
    const oldTurn = room.turnId;

    let actionInput = input;
    if (input.action === "join") {
      const profile = currentProfile ?? await getUserProfile(id);

      if (profile.planId !== "business") {
        const existingActiveRoomId = await findUserActiveRoom(id, room.id);
        if (existingActiveRoomId) {
          fail(
            "You already have an active conversation. End it before joining another.",
            409,
            { code: "ACTIVE_CONVERSATION_EXISTS", activeRoomId: existingActiveRoomId }
          );
        }
      }

      const chosenLang = isLanguageCode(input.language)
        ? input.language
        : (profile.preferredLanguage ?? "en");
      const chosenName =
        profile.displayName ||
        (typeof input.name === "string" && input.name.trim()
          ? input.name.trim()
          : "Guest");
      if (!profile.preferredLanguage && isLanguageCode(chosenLang)) {
        await updateUserProfile(id, { preferredLanguage: chosenLang });
      }
      actionInput = {
        ...input,
        name: chosenName,
        avatarUrl: profile.avatarUrl,
        language: chosenLang,
        voice: profile.voiceStyle,
        walletSeconds: profile.availableSeconds,
      };
    } else if (
      input.action === "state" ||
      input.action === "sponsor" ||
      input.action === "speechStart"
    ) {
      const profile = await getUserProfile(id);
      actionInput = {
        ...input,
        walletSeconds: profile.availableSeconds,
      };
    }

    if (input.action === "preferences" && isLanguageCode(input.language)) {
      await updateUserProfile(id, { preferredLanguage: input.language });
    }

    const result = transition(room, id, actionInput);

    if (!(await writeRow(row, previous))) continue;

    const media = Boolean(process.env.LIVEKIT_URL) || live;
    if (
      media &&
      (oldState !== room.state ||
        oldTurn !== room.turnId ||
        [
          "audio",
          "remove",
          "leave",
          "join",
          "selfMute",
          "speechStart",
          "speechEnd",
          "sponsor",
        ].includes(String(input.action)))
    ) {
      await reconcileMedia(room.id);
      row.document = (await loadRow(row.id)).document;
    } else if (!media && room.state === "DRAINING_TRANSLATION") {
      const before = row.revision;
      completeDrain(room, room.turnId);
      if (!(await writeRow(row, before))) {
        row.document = (await loadRow(row.id)).document;
      }
    }

    return {
      cookie,
      body: {
        room: row.document,
        me: id,
        conflict: Boolean(result.conflict),
        ...(input.action === "audio"
          ? { audio: await createAudioToken(row.document, id) }
          : {}),
      },
    };
  }

  fail("Please try again.", 409);
}

export function _resetLocalRoomsForTesting() {
  local.rows.clear();
  local.rates.clear();
}
