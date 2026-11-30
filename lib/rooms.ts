import { randomUUID } from "node:crypto";
import {
  isLanguageCode,
  type LanguageCode,
  type VoiceStyle,
} from "./languages";

export type Mode = "duo" | "group";

export type RoomState =
  | "WAITING"
  | "READY"
  | "SPEAKING"
  | "DRAINING_TRANSLATION"
  | "ENDED";

export type MemberStatus = "joined" | "rejected" | "left";

export type Member = {
  id: string;
  name: string;
  avatarUrl: string | null;
  speaking: LanguageCode;
  listening: LanguageCode;
  status: MemberStatus;
  connected: boolean;
  muted: boolean;
  seen: number;
  voice: VoiceStyle;
  speed: number;
  original: boolean;
  /** Snapshot of this participant's available personal/company wallet seconds. */
  walletSeconds: number;
  /** Explicit sponsor userId if another participant/business chose to fund this member. */
  sponsoredBy: string | null;
};

export type Room = {
  id: string;
  mode: Mode;
  limit: number;
  state: RoomState;
  host: string;
  hostName: string;
  active: string | null;
  activeName: string | null;
  members: Member[];
  created: number;
  ended: number | null;
  expires: number;
  drainUntil: number;
  revision: number;
  turnId: string | null;
  turnStarted: number;
  lastSpeechAt: number;
  /** True ONLY when a funded participant/business explicitly opted to sponsor guests. */
  sponsorshipEnabled: boolean;
  sponsorUserId: string | null;
  /** Remaining seconds of the room's explicit sponsor (if enabled) or host snapshot. */
  creatorRemainingSeconds: number;
};

export type Input = Record<string, unknown>;

export class RoomError extends Error {
  status: number;
  code?: string;
  activeRoomId?: string;
  constructor(
    message: string,
    status = 400,
    extra?: { code?: string; activeRoomId?: string }
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.activeRoomId = extra?.activeRoomId;
  }
}

export function fail(
  message: string,
  status = 400,
  extra?: { code?: string; activeRoomId?: string }
): never {
  throw new RoomError(message, status, extra);
}

const VALID_VOICES: readonly VoiceStyle[] = ["natural", "warm", "clear"];
const DISCONNECT_THRESHOLD_MS = 28_000;
const LEAVE_THRESHOLD_MS = 90_000;
const SPEECH_INACTIVITY_TIMEOUT_MS = 18_000;
const MAX_TURN_DURATION_MS = 120_000;
const DRAIN_TIMEOUT_MS = 12_000;
const DEFAULT_ROOM_TTL_MS = 120 * 60_000; // 2 hours auto-expiry

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "Guest";
  const trimmed = value.trim().slice(0, 48);
  return trimmed || "Guest";
}

function cleanLanguage(
  value: unknown,
  fallback: LanguageCode = "en"
): LanguageCode {
  return isLanguageCode(value) ? value : fallback;
}

function cleanAvatar(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const url = value.trim();
  if (url.startsWith("https://") || url.startsWith("http://")) {
    return url.slice(0, 512);
  }
  return null;
}

function makeMember(id: string, input: Input, now: number): Member {
  const lang = cleanLanguage(input.language ?? input.speaking, "en");
  const voice: VoiceStyle = VALID_VOICES.includes(input.voice as VoiceStyle)
    ? (input.voice as VoiceStyle)
    : "natural";
  const walletSeconds =
    typeof input.walletSeconds === "number" && Number.isFinite(input.walletSeconds)
      ? Math.max(0, Math.floor(input.walletSeconds))
      : 0;
  const sponsoredBy =
    typeof input.sponsoredBy === "string" && input.sponsoredBy
      ? input.sponsoredBy
      : null;

  return {
    id,
    name: cleanName(input.name),
    avatarUrl: cleanAvatar(input.avatarUrl),
    speaking: lang,
    listening: lang,
    status: "joined",
    connected: true,
    muted: false,
    seen: now,
    voice,
    speed: 1,
    original: false,
    walletSeconds,
    sponsoredBy,
  };
}

export function createRoom(
  hostId: string,
  input: Input,
  now = Date.now()
): Room {
  const mode: Mode = input.mode === "group" ? "group" : "duo";
  const rawLimit =
    typeof input.limit === "number" && Number.isInteger(input.limit)
      ? Math.max(2, Math.min(25, input.limit))
      : 4;
  const limit = mode === "duo" ? 2 : rawLimit;

  const creatorRemainingSeconds =
    typeof input.creatorRemainingSeconds === "number" &&
    Number.isFinite(input.creatorRemainingSeconds)
      ? Math.max(0, Math.floor(input.creatorRemainingSeconds))
      : 0;

  const hostMember = makeMember(
    hostId,
    { ...input, walletSeconds: creatorRemainingSeconds },
    now
  );

  const expiresMs =
    typeof input.expiresMinutes === "number" &&
    Number.isInteger(input.expiresMinutes) &&
    input.expiresMinutes >= 1 &&
    input.expiresMinutes <= 1440
      ? input.expiresMinutes * 60_000
      : DEFAULT_ROOM_TTL_MS;

  // Never automatically charge QR creator unless they explicitly opt into sponsorship
  const sponsorGuests =
    Boolean(input.sponsorGuests) && creatorRemainingSeconds > 0;

  return {
    id: randomUUID(),
    mode,
    limit,
    state: "WAITING",
    host: hostId,
    hostName: hostMember.name,
    active: null,
    activeName: null,
    members: [hostMember],
    created: now,
    ended: null,
    expires: now + expiresMs,
    drainUntil: 0,
    revision: 0,
    turnId: null,
    turnStarted: 0,
    lastSpeechAt: 0,
    sponsorshipEnabled: sponsorGuests,
    sponsorUserId: sponsorGuests ? hostId : null,
    creatorRemainingSeconds,
  };
}

/**
 * Resolves which valid wallet funds translation for a participant.
 * - Uses explicit sponsor wallet ONLY when explicitly enabled/assigned.
 * - Otherwise uses the participant's own personal wallet.
 * - Never auto-charges a QR creator merely for creating the QR code.
 */
export function resolveTranslationPayer(
  room: Room,
  participantId: string
): { payerId: string | null; funded: boolean; remainingSeconds: number } {
  const member = room.members.find(
    (m) => m.id === participantId && m.status === "joined"
  );
  if (!member) {
    return { payerId: null, funded: false, remainingSeconds: 0 };
  }

  // 1. Explicit per-member sponsorship
  if (member.sponsoredBy) {
    const sponsor = room.members.find((m) => m.id === member.sponsoredBy);
    const bal = sponsor?.walletSeconds ?? 0;
    if (sponsor && bal > 0) {
      return { payerId: sponsor.id, funded: true, remainingSeconds: bal };
    }
  }

  // 2. Explicit room-level sponsorship (e.g., Business shared wallet or host opted in)
  if (room.sponsorshipEnabled && room.sponsorUserId) {
    const sponsor = room.members.find((m) => m.id === room.sponsorUserId);
    const bal = sponsor?.walletSeconds ?? room.creatorRemainingSeconds;
    if (bal > 0) {
      return {
        payerId: room.sponsorUserId,
        funded: true,
        remainingSeconds: bal,
      };
    }
  }

  // 3. Participant's own personal wallet by default
  if (member.walletSeconds > 0) {
    return {
      payerId: member.id,
      funded: true,
      remainingSeconds: member.walletSeconds,
    };
  }

  return { payerId: null, funded: false, remainingSeconds: 0 };
}

function joinedMembers(room: Room): Member[] {
  return room.members.filter((m) => m.status === "joined");
}

function grantAutoTurn(room: Room, member: Member, now: number): void {
  room.active = member.id;
  room.activeName = member.name;
  room.turnId = randomUUID();
  room.turnStarted = now;
  room.lastSpeechAt = now;
  room.state = "SPEAKING";
}

function releaseTurn(room: Room): void {
  room.active = null;
  room.activeName = null;
  room.turnId = null;
  room.drainUntil = 0;
  room.lastSpeechAt = 0;
  room.state = joinedMembers(room).length > 1 ? "READY" : "WAITING";
}

function endRoom(room: Room, now: number): void {
  releaseTurn(room);
  room.state = "ENDED";
  room.ended = now;
}

function leaveMember(room: Room, member: Member, now: number): void {
  member.status = "left";
  member.connected = false;
  if (room.active === member.id) {
    releaseTurn(room);
  }
  const remaining = joinedMembers(room);
  if (room.mode === "duo") {
    if (remaining.length === 0 || room.members.length >= 2) {
      endRoom(room, now);
    }
    return;
  }
  if (room.host === member.id) {
    const successor = remaining[0];
    if (successor) {
      room.host = successor.id;
      room.hostName = successor.name;
    } else {
      endRoom(room, now);
    }
  }
}

export function maintain(room: Room, now = Date.now()): void {
  if (room.state === "ENDED") return;
  if (room.expires <= now) {
    endRoom(room, now);
    return;
  }

  for (const m of room.members) {
    if (m.status !== "joined") {
      m.connected = false;
      continue;
    }
    const elapsed = now - m.seen;
    if (elapsed > LEAVE_THRESHOLD_MS) {
      leaveMember(room, m, now);
    } else if (elapsed > DISCONNECT_THRESHOLD_MS) {
      m.connected = false;
      if (room.active === m.id && room.state === "SPEAKING") {
        releaseTurn(room);
      }
    } else {
      m.connected = true;
    }
  }

  if (room.state === "DRAINING_TRANSLATION" && now >= room.drainUntil) {
    releaseTurn(room);
  }

  if (
    room.state === "SPEAKING" &&
    (now - room.turnStarted > MAX_TURN_DURATION_MS ||
      (room.lastSpeechAt > 0 &&
        now - room.lastSpeechAt > SPEECH_INACTIVITY_TIMEOUT_MS))
  ) {
    room.state = "DRAINING_TRANSLATION";
    room.drainUntil = now + DRAIN_TIMEOUT_MS;
  }

  if (room.state === "WAITING" && joinedMembers(room).length > 1) {
    room.state = "READY";
  }
  if (room.state === "READY" && joinedMembers(room).length <= 1) {
    room.state = "WAITING";
  }
}

export type TransitionResult = {
  conflict?: boolean;
};

export function transition(
  room: Room,
  userId: string,
  input: Input,
  now = Date.now()
): TransitionResult {
  maintain(room, now);
  const action = String(input.action ?? "");
  const m = room.members.find((p) => p.id === userId);

  if (action === "join") {
    if (room.state === "ENDED") {
      fail("This conversation has ended.", 410);
    }
    if (m?.status === "rejected") {
      fail("You were removed from this conversation.", 403);
    }
    if (m?.status === "joined") {
      m.seen = now;
      m.connected = true;
      if (typeof input.name === "string" && input.name.trim()) {
        m.name = cleanName(input.name);
      }
      if (isLanguageCode(input.language)) {
        m.speaking = input.language;
        m.listening = input.language;
      }
      if (typeof input.walletSeconds === "number") {
        m.walletSeconds = Math.max(0, Math.floor(input.walletSeconds));
      }
      maintain(room, now);
      return {};
    }
    const activeCount = joinedMembers(room).length;
    if (activeCount >= room.limit || room.members.length >= 100) {
      fail(
        room.mode === "duo"
          ? "This conversation already has two people."
          : "This group conversation is full.",
        409
      );
    }
    const guest = makeMember(
      userId,
      {
        ...input,
        sponsoredBy:
          room.sponsorshipEnabled && room.sponsorUserId
            ? room.sponsorUserId
            : null,
      },
      now
    );
    if (m) {
      Object.assign(m, guest);
    } else {
      room.members.push(guest);
    }
    maintain(room, now);
    return {};
  }

  if (!m || m.status === "left" || m.status === "rejected") {
    fail("You are no longer in this conversation.", 403);
  }

  m.seen = now;
  m.connected = true;
  if (typeof input.walletSeconds === "number") {
    m.walletSeconds = Math.max(0, Math.floor(input.walletSeconds));
  }

  if (action === "state") {
    maintain(room, now);
    return {};
  }

  if (action === "leave") {
    if (room.state !== "ENDED") leaveMember(room, m, now);
    maintain(room, now);
    return {};
  }

  if (room.state === "ENDED") {
    fail("This conversation has ended.", 410);
  }

  switch (action) {
    case "audio":
      break;

    case "sponsor": {
      const enabled = input.enabled !== false;
      const targetId =
        typeof input.target === "string" && input.target ? input.target : null;

      if (enabled && m.walletSeconds <= 0) {
        fail("Purchase translation minutes before sponsoring others.", 402);
      }

      if (targetId) {
        const target = room.members.find(
          (p) => p.id === targetId && p.status === "joined"
        );
        if (!target || target.id === userId) {
          fail("Choose another participant to sponsor.");
        }
        target.sponsoredBy = enabled ? userId : null;
      } else {
        room.sponsorshipEnabled = enabled;
        room.sponsorUserId = enabled ? userId : null;
        if (enabled) {
          room.creatorRemainingSeconds = m.walletSeconds;
        }
        for (const member of room.members) {
          if (member.id !== userId && member.status === "joined") {
            member.sponsoredBy = enabled ? userId : null;
          }
        }
      }
      break;
    }

    case "speechStart": {
      if (m.muted) return { conflict: false };
      if (room.active === userId && room.state === "SPEAKING") {
        room.lastSpeechAt = now;
        return {};
      }
      if (room.active && room.active !== userId) {
        return { conflict: true };
      }
      if (room.state === "DRAINING_TRANSLATION") {
        return { conflict: true };
      }
      grantAutoTurn(room, m, now);
      break;
    }

    case "speechEnd": {
      if (room.active === userId && room.state === "SPEAKING") {
        room.state = "DRAINING_TRANSLATION";
        room.drainUntil = now + DRAIN_TIMEOUT_MS;
      }
      break;
    }

    case "selfMute": {
      m.muted = typeof input.muted === "boolean" ? input.muted : !m.muted;
      if (m.muted && room.active === userId && room.state === "SPEAKING") {
        room.state = "DRAINING_TRANSLATION";
        room.drainUntil = now + DRAIN_TIMEOUT_MS;
      }
      break;
    }

    case "preferences": {
      if (isLanguageCode(input.language)) {
        m.speaking = input.language;
        m.listening = input.language;
      }
      if (VALID_VOICES.includes(input.voice as VoiceStyle)) {
        m.voice = input.voice as VoiceStyle;
      }
      if (typeof input.original === "boolean") {
        m.original = input.original;
      }
      break;
    }

    case "remove": {
      if (room.host !== userId) {
        fail("Only the conversation host can remove a participant.", 403);
      }
      const target = room.members.find((p) => p.id === input.target);
      if (!target || target.id === userId) {
        fail("Choose another participant.");
      }
      leaveMember(room, target, now);
      target.status = "rejected";
      break;
    }

    case "end": {
      if (room.mode === "group" && room.host !== userId) {
        leaveMember(room, m, now);
      } else {
        endRoom(room, now);
      }
      break;
    }

    default:
      fail("Unsupported conversation action.");
  }

  maintain(room, now);
  return {};
}

export function completeDrain(
  room: Room,
  turnId: string | null,
  now = Date.now()
): void {
  if (room.state === "DRAINING_TRANSLATION" && room.turnId === turnId) {
    releaseTurn(room);
    maintain(room, now);
  }
}

export function getRoomPreview(room: Room, now = Date.now()) {
  maintain(room, now);
  const count = joinedMembers(room).length;
  return {
    mode: room.mode,
    hostName: room.hostName,
    state: room.state,
    participantCount: count,
    limit: room.limit,
    isFull: count >= room.limit,
    sponsorshipEnabled: room.sponsorshipEnabled,
  };
}
