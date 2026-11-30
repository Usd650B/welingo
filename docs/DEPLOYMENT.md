# WeLingo Production Deployment & Two-Phone Testing Guide

WeLingo uses a clean split-architecture:

- **Frontend & short-lived APIs (`app/`)** -> Deployed to **Vercel**
- **Database, Anonymous Guest Auth & Realtime (`supabase/`)** -> **Supabase PostgreSQL**
- **Real-time WebRTC Audio SFU** -> **LiveKit Cloud** (or self-hosted LiveKit)
- **Persistent AI Audio Translation Worker (`worker/`)** -> Deployed to a container platform (**Fly.io**, **Railway**, **Google Cloud Run** with `min-instances=1`, or **Render**) — **never** inside Vercel serverless functions

---

## 1. Supabase Setup & Migrations

1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. Enable **Anonymous Sign-Ins** and **Google** OAuth:
   - Navigate to **Authentication -> Providers -> Anonymous Sign-Ins** and enable it (for zero-friction guest joining).
   - Enable **Google** OAuth and add `https://<your-domain>/auth/callback` (and `http://localhost:3000/auth/callback` for local dev) to **Authentication -> URL Configuration -> Redirect URLs**.
3. Apply both non-destructive schema migrations in order ([`001_conversations.sql`](../supabase/migrations/001_conversations.sql) then [`002_phone_call_redesign.sql`](../supabase/migrations/002_phone_call_redesign.sql)):
   - Option A (CLI):
     ```bash
     supabase link --project-ref <your-project-ref>
     supabase db push
     ```
   - Option B (Dashboard): Open **SQL Editor**, paste the entire contents of `supabase/migrations/001_conversations.sql`, and run once.
4. (Optional but recommended) Enable `pg_cron` under **Database -> Extensions** so expired rooms, guest sessions, and rate-limit windows clean up hourly.
5. Copy from **Project Settings -> API**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (**server-only — never expose to the browser**)

---

## 2. LiveKit Setup

1. Create a project on [LiveKit Cloud](https://cloud.livekit.io) (or deploy LiveKit Server).
2. Create an API key pair and record:
   - `LIVEKIT_URL` (e.g. `wss://<project>.livekit.cloud`)
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`

---

## 3. AI Translation Providers Setup

WeLingo's persistent worker uses modular interfaces (`SpeechRecognitionProvider`, `TranslationProvider`, `SpeechSynthesisProvider`).

### Recommended Production Stack (Full Tanzanian Kiswahili `sw-TZ` + `en`, `fr`, `ar`, `pt`)

1. Create an **Azure Speech** resource (e.g. `eastus`, `westeurope`, or `southafricanorth` — verify neural voices `sw-TZ-RehemaNeural` and `sw-TZ-DaudiNeural` are available in your chosen region).
2. Create an **Azure Translator** (Global) resource.
3. Configure:
   - `SPEECH_PROVIDER=azure`
   - `TRANSLATION_PROVIDER=azure`
   - `TTS_PROVIDER=azure`
   - `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`
   - `AZURE_TRANSLATOR_KEY`, `AZURE_TRANSLATOR_REGION`

### Alternative Providers

- `SPEECH_PROVIDER=openai` / `TRANSLATION_PROVIDER=openai` / `TTS_PROVIDER=openai` (requires `OPENAI_API_KEY` or `AI_PROVIDER_API_KEY`). Note: OpenAI TTS does not guarantee Tanzanian Kiswahili parity, so `sw` is excluded from verified live languages when `TTS_PROVIDER=openai`.
- `TTS_PROVIDER=elevenlabs` (requires `ELEVENLABS_API_KEY`; supports `en`, `fr`, `ar`, `pt`).

---

## 4. Deploy the Persistent Audio Worker (`worker/`)

Generate a shared 32-byte secret used by Vercel and the worker:

```bash
openssl rand -hex 32
```

Set `WORKER_AUTH_SECRET` to this value on **both** Vercel and the worker container.

### Option A: Deploy to Fly.io / Railway / Render (Dockerfile)

1. Point the service build context to `./worker` using `worker/Dockerfile`.
2. Configure **1 persistent replica** (disable scale-to-zero; keep `--workers 1` so room sessions stay pinned in memory).
3. Configure health check path `/health` on port `8080`.
4. Set environment variables on the worker:
   - `NEXT_PUBLIC_APP_URL=https://your-domain.com`
   - `WORKER_AUTH_SECRET=<shared-secret>`
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
   - `SPEECH_PROVIDER=azure`, `TRANSLATION_PROVIDER=azure`, `TTS_PROVIDER=azure`
   - `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_TRANSLATOR_KEY`, `AZURE_TRANSLATOR_REGION`
5. Verify the worker responds with `200 OK` at `https://<worker-host>/health` and `https://<worker-host>/capabilities`.

### Option B: Local Docker Verification

```bash
cd worker
docker build -t welingo-worker .
docker run --rm --env-file ../.env.worker -p 8080:8080 welingo-worker
```

---

## 5. Deploy Frontend & APIs to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket and import it in [Vercel](https://vercel.com/new), or run `npx vercel`.
2. In **Vercel Project Settings -> Environment Variables**, configure:
   - `NEXT_PUBLIC_APP_URL` -> `https://your-domain.com`
   - `WELINGO_MODE` -> `demo` (to test room sync & QR invites without paid AI keys) OR `live` (once LiveKit + Worker + AI keys are configured)
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (Server-only)
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
   - `SPEECH_PROVIDER`, `TRANSLATION_PROVIDER`, `TTS_PROVIDER`
   - `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` (enables live neural voice previews via `/api/audio/preview`)
   - `WORKER_URL` -> `https://<worker-host>`
   - `WORKER_AUTH_SECRET` -> `<shared-secret>`
3. Attach your custom production domain in **Vercel -> Domains** (HTTPS is mandatory for browser microphone access on mobile phones) and update `NEXT_PUBLIC_APP_URL` on both Vercel and the worker, then redeploy.

---

## 6. Exact Steps to Test with Two Physical Phones

### A. Demo Mode Test (No paid AI keys required; requires Supabase or local network HTTPS)

1. Deploy the Next.js app to Vercel with `WELINGO_MODE=demo` and your Supabase env vars configured (so Phone A and Phone B sync over HTTPS via Supabase PostgreSQL + Realtime).
2. Put earphones in **Phone A** and **Phone B** (wired earphones, AirPods, or Bluetooth earbuds).
3. **Phone A (Host)**:
   - Open `https://<your-vercel-url>/talk`.
   - Tap **Start conversation** -> choose **Kiswahili** -> enter display name (e.g. `Asha`) -> test microphone & playback -> tap **One-to-one** -> tap **Create conversation room**.
   - Tap **Invite / QR** -> tap **Display QR in fullscreen**.
4. **Phone B (Guest)**:
   - Point Phone B's native camera at Phone A's QR code and tap the link (`https://<your-vercel-url>/join/<token>`).
   - Confirm the room name appears -> choose **Français** -> enter display name (e.g. `Moussa`) -> test sound -> tap **Join conversation**.
5. **Test live multi-device sync & turn-taking**:
   - Confirm both phones show both participants immediately.
   - On Phone A, tap **Request to speak** -> verify Phone A holds the floor and Phone B cannot speak simultaneously.
   - Tap a curated Kiswahili Demo phrase on Phone A -> confirm Phone B receives the French caption (`Demo translation`) and hears browser speech synthesis in French.
   - On Phone B, tap **Join speaking queue** -> on Phone A, tap **Finish speaking** -> confirm the floor automatically transfers to Phone B!

### B. Live Mode Test (Full Real-Time Voice Translation)

1. Ensure `WELINGO_MODE=live`, LiveKit credentials, Azure Speech/Translator keys, and the persistent Docker worker (`WORKER_URL`, `WORKER_AUTH_SECRET`) are deployed and `/health` returns `{"ready": true}`.
2. Repeat Steps 2–4 above with **Phone A (Kiswahili)** and **Phone B (Français)** (and optionally Phone C in **العربية** and Phone D in **Português** in a Group room!).
3. On both phones, tap **Enable audio playback** if prompted by Safari/Chrome autoplay policies.
4. On Phone A, tap **Request to speak** and speak a natural Kiswahili sentence into your earphones' microphone.
5. Confirm Phone B hears natural French neural speech through their earphones within ~1–3 seconds (depending on network conditions), sees live captions, and never hears overlapping original audio unless Original Audio mode is toggled on.
6. Open **Audio & voice settings** to inspect real measured pipeline latency (`STT`, `Translate`, `TTS`, `Total`) and test **Voice preview**.
