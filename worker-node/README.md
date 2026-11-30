# WeLingo Persistent Node.js Audio Translation Worker

Runs outside Vercel serverless functions (on **Railway**, **Fly.io**, or **Google Cloud Run**) to maintain persistent WebRTC connections to LiveKit and persistent WebSocket connections to OpenAI's Realtime APIs.

## Architecture

```
Microphone -> WebRTC / LiveKit -> worker-node -> OpenAI Realtime API
           -> 24 kHz PCM16 Audio -> LiveKit -> Recipient Earphones
```

- **Primary model:** `gpt-realtime-translate` via `wss://api.openai.com/v1/realtime/translations` (24 kHz PCM16, 200ms frames, 13 official output languages, 70+ input languages, `$0.034/min` audio duration).
- **Fallback models:** `gpt-realtime-2.1-mini` (economical) and `gpt-realtime-2.1` (higher quality) via `wss://api.openai.com/v1/realtime`, strictly constrained with WeLingo Interpreter system instructions (`tools: []`, `tool_choice: "none"`, `reasoning.effort: "low"`), enabled only after validation (`OPENAI_FALLBACK_ENABLED=true`).
- **Stream Reuse:** Multiple listeners sharing the same `(targetLanguage, voiceStyle, speed)` receive a single shared OpenAI stream and LiveKit track (`translation:<lang>:<voice>:<speed>`).
- **Same-Language Bypass:** Listeners sharing the speaker's language receive direct WebRTC audio with zero OpenAI cost.

## Required Environment Variables

```env
PORT=8080
NEXT_PUBLIC_APP_URL=https://your-welingo-domain.com
WORKER_AUTH_SECRET=<same 32-byte secret configured on Vercel>

LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...

AI_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_TRANSLATION_MODEL=gpt-realtime-translate
OPENAI_FALLBACK_MODEL=gpt-realtime-2.1-mini
OPENAI_QUALITY_FALLBACK_MODEL=gpt-realtime-2.1
OPENAI_LIVE_TRANSCRIPTION_MODEL=gpt-live-transcribe
OPENAI_TRANSCRIPTION_MODEL=gpt-transcribe
OPENAI_FALLBACK_ENABLED=false
OPENAI_IDLE_TIMEOUT_MS=45000
MAX_CONCURRENT_SESSIONS=50
```

## Deploy to Railway

1. Connect the repository to a new Railway service.
2. Point Railway to `worker-node/railway.toml` (builds `worker-node/Dockerfile` from the repository root context).
3. Add all environment variables above in Railway Variables.
4. Set `WORKER_URL=https://<your-railway-service>.up.railway.app` and the matching `WORKER_AUTH_SECRET` in Vercel.
5. Verify `GET https://<your-railway-service>.up.railway.app/health` returns `ready: true`.

## Local Development & QA

```bash
cd worker-node
npm install
npm test
npm run qa      # Runs priority bidirectional QA evaluation suite
npm run start
```
