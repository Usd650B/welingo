# WeLingo Persistent Audio Translation Worker

A standalone, persistent Python audio worker designed to run on container platforms (Fly.io, Railway, Google Cloud Run with min-instances=1, Render, or Docker VPS) — **never** inside Vercel serverless functions.

## Architecture

1. Connects to active LiveKit WebRTC rooms as a hidden translator participant (`welingo-translator`).
2. Authorizes incoming microphone audio strictly against `POST /api/rooms` (`action: "workerState"`), immediately rejecting unauthorized speakers or muted frames.
3. Applies RMS silence gating with hangover and streams 16 kHz mono PCM into the configured `SpeechRecognitionProvider`.
4. Sends interim captions in the speaker's language; translates finalized stable phrases incrementally via `TranslationProvider`.
5. Groups active listeners by `(listening_language, voice_style, speed)` and synthesizes 24 kHz neural audio once per group via `SpeechSynthesisProvider`, publishing shared ordered LiveKit tracks (`translation:{lang}:{voice}:{speed}`).
6. Measures stage latencies (`stt_ms`, `translation_ms`, `tts_first_byte_ms`, `end_to_end_ms`) and publishes aggregate metrics without storing transcripts.

## Provider Matrix

| Provider | Speech Recognition | Translation | Neural TTS | Tanzanian Kiswahili (`sw-TZ`) |
| --- | --- | --- | --- | --- |
| `azure` (recommended default) | Streaming (`sw-TZ`, `en-US`, `fr-FR`, `ar-EG`, `pt-PT`) | Azure Translator v3 | Neural voices (`RehemaNeural`, `DaudiNeural`, etc.) | Full verified support |
| `openai` | VAD-segmented (`gpt-4o-mini-transcribe`) | Tone-preserving conversational GPT translation | `gpt-4o-mini-tts` (`en`, `fr`, `ar`, `pt` only) | STT + Translation; use `azure` for `sw-TZ` TTS |
| `elevenlabs` | — | — | `eleven_multilingual_v2` (`en`, `fr`, `ar`, `pt`) | Not verified for `sw-TZ` |

WeLingo refuses unsupported provider/language combinations rather than silently producing degraded audio.

## Local Docker Run

```bash
cd worker
docker build -t welingo-worker .
docker run --rm --env-file ../.env.worker -p 8080:8080 welingo-worker
```

Or with Docker Compose:

```bash
cd worker
docker compose up --build
```

## Health & Capabilities Endpoints

- `GET /health` — Readiness check, active room count, and verified provider capabilities.
- `GET /capabilities` — Active `SPEECH_PROVIDER`, `TRANSLATION_PROVIDER`, `TTS_PROVIDER`, and verified language intersection.
- `POST /rooms/sync` — Authenticated (`Authorization: Bearer <WORKER_AUTH_SECRET>`) room state sync called by the Next.js API.

## Unit Tests

```bash
python -m unittest worker/test_worker.py
```
