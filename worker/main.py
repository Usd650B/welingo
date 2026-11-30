"""WeLingo persistent real-time audio translation worker.

Run one persistent service instance outside Vercel serverless functions.
Room, turn coordination, and wallet balance authority belong strictly to the DB.
The worker:
  - Joins active LiveKit rooms as `welingo-translator`
  - Authorizes incoming microphone audio strictly against server room state
  - Applies RMS silence gating & streams 16 kHz mono PCM into configured STT
  - Translates short finalized phrases incrementally (NEVER emits or persists user transcripts)
  - Reuses a single translated 24 kHz neural audio track per (language, voice, speed) group
  - Serializes playout per track so translated speech never overlaps
  - Meters ONLY active translated speech × distinct translated target streams (never charges silence)
"""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import time
from collections import defaultdict
from contextlib import asynccontextmanager, suppress
from uuid import UUID

import httpx
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

from providers import (
    LANGUAGES,
    UnsupportedLanguageError,
    active_capabilities,
    pcm16_rms,
    providers,
)

try:
    from livekit import api as lk_api
    from livekit import rtc
except ImportError:
    lk_api = None  # type: ignore[assignment]
    rtc = None  # type: ignore[assignment]

log = logging.getLogger("uvicorn.error")
sessions: dict[str, Session] = {}
locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


def language(value: str) -> str:
    code = value.lower().split("-")[0]
    if code not in LANGUAGES:
        raise ValueError(f"Unsupported configured language: {value}")
    return code


def groups(members: list[dict], speaker: str) -> dict[tuple[str, str, float], list[str]]:
    """Group active listeners by (listening_language, voice_style, speed)."""
    result: dict[tuple[str, str, float], list[str]] = defaultdict(list)
    for member in members:
        if member["id"] == speaker:
            continue
        if member["status"].lower() in (
            "left",
            "removed",
            "disconnected",
            "rejected",
            "pending",
        ):
            continue
        if member.get("original") is True:
            continue
        voice = member.get("voice", "natural")
        speed = round(float(member.get("speed", 1)), 1)
        if voice not in ("natural", "warm", "clear") or speed not in (
            0.8,
            0.9,
            1.0,
            1.1,
            1.2,
        ):
            voice, speed = "natural", 1.0
        result[(language(member["listening"]), voice, speed)].append(member["id"])
    return result


class Session:
    def __init__(self, state: dict):
        if rtc is None:
            raise RuntimeError("livekit package is required to run live audio sessions.")
        self.id: str = state["id"]
        self.room = rtc.Room()
        self.state = state
        self.verified = time.monotonic()
        self.turn: str | None = None
        self.speaker: str | None = None
        self.source: str = "en"
        self.recognizer = None
        self.tasks: set[asyncio.Task] = set()
        self.outputs: dict[tuple[str, str, float], tuple[object, object, asyncio.Lock]] = {}
        self.queue: asyncio.Queue = asyncio.Queue(maxsize=40)
        self.accept_segments = False
        self.drained: str | None = None
        self.finishing: asyncio.Task | None = None
        self.work: asyncio.Task | None = None
        self.closed = False
        self.silence_hangover_frames: int = 0
        self.active_speech_ms: float = 0.0
        self.funded_listeners: set[str] = set()

    def spawn(self, coro):
        task = asyncio.create_task(coro)
        self.tasks.add(task)

        def complete(done: asyncio.Task):
            self.tasks.discard(done)
            if not done.cancelled() and done.exception():
                log.error("Audio task failed: %s", type(done.exception()).__name__)

        task.add_done_callback(complete)
        return task

    async def connect(self):
        token = (
            lk_api.AccessToken()
            .with_identity("welingo-translator")
            .with_grants(lk_api.VideoGrants(room_join=True, room=self.id))
            .to_jwt()
        )
        self.room.on(
            "track_subscribed",
            lambda track, pub, person: (
                self.spawn(self.receive(track, person.identity))
                if track.kind == rtc.TrackKind.KIND_AUDIO
                else None
            ),
        )
        await self.room.connect(
            os.environ["LIVEKIT_URL"],
            token,
            options=rtc.RoomOptions(auto_subscribe=True),
        )
        self.work = self.spawn(self.process())

    def is_funded(self, speaker_rec: dict) -> bool:
        """Verify speaker has a valid personal wallet or explicit sponsor with remaining seconds."""
        sponsor_id = speaker_rec.get("sponsoredBy") or (
            self.state.get("sponsorUserId")
            if self.state.get("sponsorshipEnabled")
            else None
        )
        if sponsor_id:
            sponsor = next(
                (m for m in self.state.get("members", []) if m["id"] == sponsor_id),
                None,
            )
            if sponsor and int(sponsor.get("walletSeconds", 0)) > 0:
                return True
            if (
                self.state.get("sponsorshipEnabled")
                and int(self.state.get("creatorRemainingSeconds", 0)) > 0
            ):
                return True
        return int(speaker_rec.get("walletSeconds", 0)) > 0

    def authorized(self, identity: str) -> bool:
        if self.closed or self.state["state"] != "SPEAKING":
            return False
        if self.turn != self.state.get("turnId") or self.state.get("active") != identity:
            return False
        if time.monotonic() - self.verified >= 2.5:
            return False
        speaker_rec = next(
            (m for m in self.state.get("members", []) if m["id"] == identity), None
        )
        if not speaker_rec or speaker_rec.get("muted"):
            return False
        # Allow speech if either the speaker OR at least one translated listener is funded
        if not self.is_funded(speaker_rec) and not self.funded_listeners:
            return False
        return True

    async def receive(self, track, identity: str):
        stream = rtc.AudioStream(track, sample_rate=16000, num_channels=1)
        try:
            async for event in stream:
                if not (self.recognizer and self.authorized(identity)):
                    continue
                pcm = bytes(event.frame.data)
                frame_ms = (len(pcm) / 2.0 / 16000.0) * 1000.0
                if pcm16_rms(pcm) >= 0.008:
                    self.silence_hangover_frames = 45
                    self.active_speech_ms += frame_ms
                    self.recognizer.write(pcm)
                elif self.silence_hangover_frames > 0:
                    self.silence_hangover_frames -= 1
                    self.recognizer.write(pcm)
        finally:
            await stream.aclose()

    async def send(self, topic: str, data: dict, recipients: list[str] | None = None):
        if recipients == []:
            return
        await self.room.local_participant.publish_data(
            json.dumps(data, ensure_ascii=False).encode("utf-8"),
            reliable=True,
            topic=topic,
            destination_identities=recipients or [],
        )

    def emit(self, turn: str, text: str, partial: bool):
        # Never broadcast or store transcripts; process only finalized phrases for voice output
        if partial or turn != self.turn or not self.accept_segments or not text:
            return
        if not self.queue.full():
            self.queue.put_nowait((turn, self.speaker, self.source, text))

    async def start(self, state: dict):
        member = next(m for m in state["members"] if m["id"] == state["active"])
        self.source = language(member["speaking"])
        self.speaker = member["id"]
        self.turn = turn = state["turnId"]
        self.accept_segments = True
        self.silence_hangover_frames = 0
        self.active_speech_ms = 0.0
        self.funded_listeners = set()
        # Reserve billable translation balance atomically before starting STT/TTS for distinct target languages
        target_groups = groups(state["members"], self.speaker)
        translated_listeners = [
            uid
            for (lang, _, _), uids in target_groups.items()
            if lang != self.source
            for uid in uids
        ]
        if translated_listeners:
            try:
                reservation = await reserve_usage(
                    self.id, turn, self.speaker, translated_listeners
                )
                funded = set(reservation.get("fundedListeners") or [])
                if not reservation.get("allowed", False) or not funded:
                    self.recognizer = None
                    self.accept_segments = False
                    return
                self.funded_listeners = funded
            except Exception as exc:
                log.warning("Reservation failed room=%s: %s", self.id, type(exc).__name__)
                self.recognizer = None
                self.accept_segments = False
                return
        try:
            recognizer = app.state.recognition(
                self.source,
                lambda text, partial: self.emit(turn, text, partial),
                lambda msg: self.spawn(report_error(self.id, "STT_ERROR", msg)),
            )
            self.recognizer = recognizer
            await recognizer.start()
        except UnsupportedLanguageError as exc:
            log.warning("Unsupported language room=%s: %s", self.id, exc)
            self.spawn(report_error(self.id, "UNSUPPORTED_LANGUAGE", str(exc)))
            self.recognizer = None
            self.accept_segments = False

    async def finish(self):
        turn = self.turn
        rec, self.recognizer = self.recognizer, None
        try:
            if rec:
                await rec.finish()
        except Exception:
            log.warning("Speech recognizer did not finalize cleanly room=%s", self.id)
        finally:
            self.accept_segments = False
        await self.queue.join()
        await asyncio.gather(
            *(source.wait_for_playout() for source, _, _ in self.outputs.values())
        )
        # Meter ONLY active translated speech per effective payer x distinct target languages
        # (never charges silence, never charges same-language audio, reuses shared streams per payer)
        if self.active_speech_ms >= 500 and self.speaker:
            target_groups = groups(self.state["members"], self.speaker)
            members_by_id = {m["id"]: m for m in self.state.get("members", [])}
            payer_langs: dict[str, set[str]] = defaultdict(set)
            payer_rep_listener: dict[str, str] = {}

            for (lang, _, _), uids in target_groups.items():
                if lang == self.source:
                    continue
                for uid in uids:
                    if self.funded_listeners and uid not in self.funded_listeners:
                        continue
                    member_rec = members_by_id.get(uid) or {}
                    effective_payer = (
                        member_rec.get("sponsoredBy")
                        or (
                            self.state.get("sponsorUserId")
                            if self.state.get("sponsorshipEnabled")
                            else None
                        )
                        or uid
                    )
                    payer_langs[effective_payer].add(lang)
                    payer_rep_listener.setdefault(effective_payer, uid)

            seconds = max(1, round(self.active_speech_ms / 1000.0))
            for payer_id, langs in payer_langs.items():
                rep_listener = payer_rep_listener[payer_id]
                idem_key = f"{self.id}:{turn}:{payer_id}" if turn else None
                with suppress(Exception):
                    await report_usage(
                        self.id,
                        seconds,
                        len(langs),
                        speaker_id=self.speaker,
                        listener_id=rep_listener,
                        turn_id=turn,
                        source_language=self.source,
                        target_language=",".join(sorted(langs)),
                        idempotency_key=idem_key,
                    )
        self.active_speech_ms = 0.0
        self.funded_listeners = set()
        self.drained = turn
        self.turn = None
        self.finishing = None

    async def apply(self, state: dict):
        if state["revision"] < self.state["revision"]:
            return
        self.state = state
        self.verified = time.monotonic()
        if (
            self.turn
            and (state.get("turnId") != self.turn or state["state"] != "SPEAKING")
            and not self.finishing
        ):
            self.finishing = self.spawn(self.finish())
        if state["state"] == "SPEAKING" and state.get("turnId") and self.turn is None:
            await self.start(state)

    async def output(self, key: tuple[str, str, float]):
        if key not in self.outputs:
            lang, voice, speed = key
            source = rtc.AudioSource(24000, 1, queue_size_ms=300)
            track = rtc.LocalAudioTrack.create_audio_track(
                f"translation:{lang}:{voice}:{speed:g}", source
            )
            await self.room.local_participant.publish_track(track)
            self.outputs[key] = (source, track, asyncio.Lock())
        return self.outputs[key][0], self.outputs[key][2]

    async def render(self, key: tuple[str, str, float], text: str, speaker: str):
        source, track_lock = await self.output(key)
        lang, voice, speed = key
        async with track_lock:
            async for pcm in app.state.synthesis.synthesize(
                text, lang, speaker, voice, speed
            ):
                if (
                    self.state.get("turnId") != self.turn
                    or self.state["state"] not in ("SPEAKING", "DRAINING_TRANSLATION")
                ):
                    return
                if pcm:
                    await source.capture_frame(
                        rtc.AudioFrame(pcm, 24000, 1, len(pcm) // 2)
                    )

    async def phrase(self, turn: str, speaker: str, source: str, text: str):
        if self.state.get("turnId") != turn:
            return
        target_groups = groups(self.state["members"], speaker)

        async def deliver(lang: str):
            if lang == source:
                return
            t0 = time.monotonic()
            translated = await app.state.translation.translate(text, source, lang)
            if self.state.get("turnId") != turn:
                return
            await asyncio.gather(
                *(
                    self.render(key, translated, speaker)
                    for key in target_groups
                    if key[0] == lang
                )
            )
            log.info(
                "voice_translated room=%s lang=%s ms=%d",
                self.id,
                lang,
                round((time.monotonic() - t0) * 1000),
            )

        await asyncio.gather(
            *(deliver(lang) for lang in {key[0] for key in target_groups}),
            return_exceptions=False,
        )

    async def process(self):
        while True:
            item = await self.queue.get()
            try:
                await asyncio.wait_for(self.phrase(*item), timeout=35)
            except Exception as exc:
                log.warning("Voice translation failed: %s", type(exc).__name__)
            finally:
                self.queue.task_done()

    async def close(self):
        self.closed = True
        if self.recognizer:
            with suppress(Exception):
                await self.recognizer.finish()
        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        await self.room.disconnect()
        for source, _, _ in self.outputs.values():
            await source.aclose()


async def authority(room_id: str) -> dict:
    response = await app.state.http.post(
        os.environ["NEXT_PUBLIC_APP_URL"].rstrip("/") + "/api/rooms",
        json={"action": "workerState", "roomId": room_id},
        headers={"Authorization": "Bearer " + os.environ["WORKER_AUTH_SECRET"]},
    )
    response.raise_for_status()
    return response.json()["room"]


async def reserve_usage(
    room_id: str,
    turn_id: str | None,
    speaker_id: str,
    listener_ids: list[str],
    reserve_seconds: int = 30,
) -> dict:
    response = await app.state.http.post(
        os.environ["NEXT_PUBLIC_APP_URL"].rstrip("/") + "/api/rooms",
        json={
            "action": "workerReserve",
            "roomId": room_id,
            "turnId": turn_id,
            "speakerId": speaker_id,
            "listenerIds": listener_ids,
            "reserveSeconds": reserve_seconds,
        },
        headers={"Authorization": "Bearer " + os.environ["WORKER_AUTH_SECRET"]},
    )
    response.raise_for_status()
    return response.json()


async def report_error(room_id: str, code: str, message: str):
    with suppress(Exception):
        await app.state.http.post(
            os.environ["NEXT_PUBLIC_APP_URL"].rstrip("/") + "/api/rooms",
            json={
                "action": "workerError",
                "roomId": room_id,
                "code": code,
                "message": message,
            },
            headers={"Authorization": "Bearer " + os.environ["WORKER_AUTH_SECRET"]},
        )


async def report_usage(
    room_id: str,
    active_seconds: int,
    streams: int,
    speaker_id: str | None = None,
    idempotency_key: str | None = None,
    listener_id: str | None = None,
    turn_id: str | None = None,
    source_language: str | None = None,
    target_language: str | None = None,
):
    payload: dict = {
        "action": "workerUsage",
        "roomId": room_id,
        "activeSpeechSeconds": active_seconds,
        "distinctTranslatedStreams": streams,
    }
    if speaker_id:
        payload["speakerId"] = speaker_id
    if listener_id:
        payload["listenerId"] = listener_id
    if turn_id:
        payload["turnId"] = turn_id
    if source_language:
        payload["sourceLanguage"] = source_language
    if target_language:
        payload["targetLanguage"] = target_language
    if idempotency_key:
        payload["idempotencyKey"] = idempotency_key
    await app.state.http.post(
        os.environ["NEXT_PUBLIC_APP_URL"].rstrip("/") + "/api/rooms",
        json=payload,
        headers={"Authorization": "Bearer " + os.environ["WORKER_AUTH_SECRET"]},
    )


async def sync(room_id: str) -> bool:
    async with locks[room_id]:
        state = await authority(room_id)
        session = sessions.get(room_id)
        if state["state"] == "ENDED" or state["expires"] < time.time() * 1000:
            if session:
                await session.close()
                sessions.pop(room_id, None)
            return True
        if not session:
            session = Session(state)
            await session.connect()
            sessions[room_id] = session
        await session.apply(state)
        return state["state"] == "DRAINING_TRANSLATION" and (
            session.drained == state.get("turnId") or not session.turn
        )


async def monitor():
    async def refresh(room_id: str):
        try:
            await sync(room_id)
        except Exception:
            session = sessions.get(room_id)
            if session and time.monotonic() - session.verified > 60:
                await session.close()
                sessions.pop(room_id, None)

    while True:
        await asyncio.sleep(1)
        await asyncio.gather(*(refresh(key) for key in list(sessions)))


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(timeout=15) as client:
        rec, translation, synthesis = providers(client)
        app.state.http = client
        app.state.recognition = rec
        app.state.translation = translation
        app.state.synthesis = synthesis
        task = asyncio.create_task(monitor())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            await asyncio.gather(
                *(s.close() for s in list(sessions.values())), return_exceptions=True
            )


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


class SyncPayload(BaseModel):
    roomId: UUID


@app.post("/rooms/sync")
async def room_sync(payload: SyncPayload, authorization: str = Header(default="")):
    if not hmac.compare_digest(authorization, "Bearer " + os.environ["WORKER_AUTH_SECRET"]):
        raise HTTPException(status_code=403)
    return {"drained": await sync(str(payload.roomId))}


@app.get("/capabilities")
async def capabilities():
    return active_capabilities()


@app.get("/health")
async def health():
    return {"ready": True, "activeRooms": len(sessions), **active_capabilities()}
