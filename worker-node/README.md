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
OPENAI_DAILY_BUDGET_USD=1
OPENAI_TURN_RESERVATION_USD=0.3
MAX_CONCURRENT_SESSIONS=1
```

## Deploy to Railway

1. Connect the repository to a new Railway service.
2. Point Railway to `worker-node/railway.toml` (builds `worker-node/Dockerfile` from the repository root context).
3. Add all environment variables above in Railway Variables.
4. Set `WORKER_URL=https://<your-railway-service>.up.railway.app` and the matching `WORKER_AUTH_SECRET` in Vercel.
5. Verify `GET https://<your-railway-service>.up.railway.app/health` returns `ready: true`.

## Local Windows MVP Development (No Paid Backend Hosting)

The worker creates outbound WebSocket connections to LiveKit and OpenAI. A free temporary Cloudflare Tunnel exposes only the local worker endpoint to Vercel, so no inbound router or public server is required.

From PowerShell:

```powershell
cd C:\Users\mabessa\OneDrive\Documents\WeLingo

# Install worker dependencies
cd worker-node
npm install

# Terminal 1: start the real LiveKit/OpenAI worker
.\start-local.ps1 -AppUrl "https://welingo.vercel.app" -Port 8765

# Terminal 2: create a temporary public URL for Vercel
.\start-tunnel.ps1 -Port 8765
```

Copy the HTTPS `https://*.trycloudflare.com` URL printed by Cloudflare into Vercel as `WORKER_URL`, set `WORKER_AUTH_SECRET` to the same value in `.env.local`, set `WELINGO_MODE=live`, and redeploy Vercel. The worker must also be configured with `NEXT_PUBLIC_APP_URL=https://welingo.vercel.app`; `start-local.ps1` sets this automatically.

Keep both terminals running while testing deployed users. The tunnel URL is temporary and changes whenever the tunnel restarts. `/health` and `/capabilities` are public health endpoints; `/rooms/sync` and `/qa/evaluate` require `WORKER_AUTH_SECRET`.

The worker keeps a UTC-day spend ledger at `%USERPROFILE%\.welingo\openai-daily-budget.json` (override with `OPENAI_BUDGET_STATE_PATH`). It reserves `$0.30` per translation turn, meters every submitted audio frame at a conservative `$0.50/minute` estimate, and starts with one concurrent Realtime session. It closes the active translation stream when the `$1/day` estimate is exhausted and settles the reservation against reported provider usage. This is an application-side estimate, not an OpenAI billing hard stop; set the OpenAI Project's own budget/alert in its dashboard as an additional guard.

Verify that each configured model can open and configure a Realtime session without sending speech audio:

```powershell
.\start-local.ps1 -AppUrl "https://welingo.vercel.app" -VerifyModels
```

### QA

```powershell
cd worker-node
npm test
npm run qa
```
