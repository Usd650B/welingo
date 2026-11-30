# WeLingo — Multilingual Voice Communication MVP

**One conversation. Many languages.**

WeLingo is a responsive, mobile-first real-time multilingual voice communication platform built with Next.js App Router, TypeScript, Tailwind CSS, Supabase (PostgreSQL, Auth, Realtime, RLS), LiveKit WebRTC, a persistent Python audio-translation worker, and server-verified payment adapters.

---

## 1. Architecture Overview

WeLingo separates stateless web/API traffic from persistent real-time audio processing:

- **Frontend & Trusted Server APIs (`app/`, `components/`, `lib/`)** — Deployed on **Vercel**. Handles landing page, Google OAuth callbacks, room state transitions, QR invitations, hosted payment checkout creation, cryptographic webhook verification, atomic wallet ledger mutations, business inquiries, early access, and the Admin Dashboard.
- **Database, Authentication & Realtime (`supabase/migrations/`)** — **Supabase PostgreSQL** with Row Level Security (RLS) on every table, immutable `wallet_ledger` and `payments` audit logs, atomic reservations (`usage_reservations`), and Supabase Realtime room state sync.
- **Real-Time WebRTC Audio Transport** — **LiveKit Cloud** (or self-hosted LiveKit). Access tokens are generated exclusively server-side with `canPublish` dynamically toggled by server-authoritative speaking coordination.
- **Persistent Speech-to-Speech Worker (`worker/`)** — Independently deployed containerized Python FastAPI + LiveKit RTC service (**Railway**, **Fly.io**, or **Google Cloud Run** with `min-instances=1`). Never runs inside Vercel serverless functions. Performs RMS silence gating, streaming STT → Translation → 24 kHz Neural TTS, per-language stream reuse, pre-flight atomic usage reservation, and idempotent metering.

---

## 2. Business Model & Single Authoritative Pricing (`lib/billing.ts`)

**Free registration. Paid translation.** New accounts always start with **0 translation seconds** (`INITIAL_WALLET_SECONDS = 0`).

- **WeLingo Personal**:
  - **Starter**: `$10/month` · 80 translation minutes (`4,800s`) · 1-to-1 & groups up to 4
  - **Plus** *(Recommended)*: `$25/month` · 220 translation minutes (`13,200s`) · 1-to-1 & groups up to 10
  - **Pro**: `$50/month` · 500 translation minutes (`30,000s`) · all personal features & priority support
- **WeLingo Pay As You Go**: `$0.15/minute` · `$3` minimum · `20m ($3)`, `50m ($7.50)`, `100m ($15)`, `200m ($30)`, `500m ($75)`, `1,000m ($150)`. Supports 1-to-1 by default (group access configurable via `PAYG_GROUP_ENABLED` / Admin Dashboard).
- **WeLingo Business**: **Custom pricing** (`Talk to sales` inquiry form → `business_inquiries` → managed in `/admin`).

---

## 3. Local Development Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Visit `http://localhost:3000` (Landing Page), `/talk` (App Dashboard), `/minutes` (Wallet & Checkout), `/settings`, `/pricing`, `/early-access`, and `/admin`.

---

## 4. Supabase Setup & Migrations

1. Create a Supabase project at [supabase.com](https://supabase.com).
2. Copy **Project URL**, **anon public key**, and **service_role secret** into `.env.local` / Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(server-only — never expose publicly)*
3. Apply all four non-destructive SQL migrations in order via Supabase CLI or SQL Editor:
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
   Migrations applied in order:
   1. `supabase/migrations/001_conversations.sql`
   2. `supabase/migrations/002_phone_call_redesign.sql`
   3. `supabase/migrations/003_business_model_and_inquiries.sql`
   4. `supabase/migrations/004_production_mvp_schema.sql`

---

## 5. Google OAuth Configuration

1. In Google Cloud Console, create an **OAuth 2.0 Web Client ID** and add your Supabase callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`).
2. In **Supabase → Authentication → Providers → Google**, enable Google and paste your Google Client ID and Client Secret.
3. In **Supabase → Authentication → Providers → Anonymous Sign-Ins**, enable Anonymous Sign-Ins (for temporary QR guests without forcing registration).
4. In **Supabase → Authentication → URL Configuration → Redirect URLs**, add:
   - `http://localhost:3000/auth/callback`
   - `https://<your-production-domain>/auth/callback`

---

## 6. LiveKit Configuration

1. Create a LiveKit Cloud project at [cloud.livekit.io](https://cloud.livekit.io).
2. Generate an API Key & Secret and configure on **both** Vercel and the persistent audio worker:
   - `LIVEKIT_URL` (`wss://<project>.livekit.cloud`)
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`

---

## 7. Speech Recognition, Translation & TTS Providers

Providers are configured independently via `SPEECH_PROVIDER`, `TRANSLATION_PROVIDER`, and `TTS_PROVIDER`:

| Language | Azure Speech + Translator + Neural TTS | OpenAI STT/Translate + OpenAI TTS |
|---|---|---|
| **Kiswahili (`sw-TZ`)** | Verified (`sw-TZ-RehemaNeural`, `sw-TZ-DaudiNeural`) | STT/Translate only (TTS not verified for `sw-TZ`) |
| **English (`en-US`)** | Verified | Verified |
| **French (`fr-FR`)** | Verified | Verified |
| **Arabic (`ar-EG`, RTL)** | Verified | Verified |
| **Portuguese (`pt-PT`)** | Verified | Verified |

**Recommended MVP production stack**: `SPEECH_PROVIDER=azure`, `TRANSLATION_PROVIDER=azure`, `TTS_PROVIDER=azure` with `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_TRANSLATOR_KEY`, and `AZURE_TRANSLATOR_REGION`.

---

## 8. Payment Provider Configuration (Tanzania & International)

WeLingo uses a modular adapter (`lib/payments-server.ts`) and **never credits wallets on browser redirects** — credits happen exclusively after verified server-side webhook confirmation:

- **Flutterwave (Recommended for Tanzania-registered entity)**: Supports Tanzania merchant onboarding, international Visa/Mastercard, East African Mobile Money (M-Pesa, Tigo Pesa/Mixx, Airtel Money), and USD/TZS hosted checkout.
  1. Set `PAYMENT_PROVIDER=flutterwave`, `FLUTTERWAVE_SECRET_KEY`, and `FLUTTERWAVE_WEBHOOK_HASH`.
  2. In Flutterwave Dashboard → Settings → Webhooks, set URL to `https://<your-domain>/api/payments/webhook` and set Secret Hash to match `FLUTTERWAVE_WEBHOOK_HASH`.
  3. Every webhook event is double-verified server-side against Flutterwave's `/v3/transactions/{id}/verify` API before crediting the wallet.
- **Stripe (Optional for US/UK/EU entity)**: Set `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and point Stripe webhook `checkout.session.completed` / `payment_intent.payment_failed` to `https://<your-domain>/api/payments/webhook`.
- **Sandbox (Local dev & automated testing only)**: Set `PAYMENT_PROVIDER=sandbox` and `SANDBOX_WEBHOOK_SECRET`.

---

## 9. Email Provider Configuration (Resend)

1. Verify your sender domain in [resend.com](https://resend.com).
2. Configure `RESEND_API_KEY` and `EMAIL_FROM="WeLingo <hello@yourdomain.com>"`.
3. Handles deduplicated Early-Access confirmations, Business inquiry confirmations, Payment receipts, Subscription notices, Low-balance alerts, and opt-in Launch announcements.

---

## 10. Persistent Audio Worker Deployment (`worker/`)

Deploy `worker/Dockerfile` to **Railway**, **Fly.io**, or **Google Cloud Run** (`min-instances=1`, `--workers 1` so LiveKit room sessions remain pinned in memory):

```bash
cd worker
docker build -t welingo-worker .
docker run --rm -p 8080:8080 --env-file ../.env.worker welingo-worker
```

Generate a shared secret (`openssl rand -hex 32`) and set `WORKER_AUTH_SECRET` on **both** Vercel and the worker. Point `WORKER_URL` on Vercel to `https://<your-worker-host>` and verify `GET /health` and `GET /capabilities`.

---

## 11. Vercel Deployment & Scheduled Cleanup

1. Import the repository into Vercel and set all environment variables from `.env.example`.
2. Set `WELINGO_ENV=production`, `WELINGO_MODE=live`, and `WELINGO_APP_MODE=PRELAUNCH` (or `LIVE` only when commercially authorized).
3. Configure `ADMIN_ACCESS_TOKEN` and/or `ADMIN_EMAILS`, plus `CRON_SECRET`.
4. Schedule a periodic call (e.g. every 5 minutes via Vercel Cron or external scheduler) to `POST https://<your-domain>/api/cron/cleanup` with header `Authorization: Bearer <CRON_SECRET>` to release expired usage reservations and stale rooms.

---

## 12. Automated Testing

```bash
npm run typecheck    # Strict TypeScript validation
npm run lint         # ESLint + React hooks validation
npm test             # Unit & API tests (auth, wallets, reservations, webhooks, inquiries, admin)
npm run test:worker  # Persistent Python audio worker unit tests
npm run build        # Production Next.js build
npm run e2e          # Playwright E2E + 8-viewport responsive matrix (320px–1920px)
```

---

## 13. Production Security Checklist

- [ ] All 4 Supabase SQL migrations applied and RLS verified enabled on every table.
- [ ] `SUPABASE_SERVICE_ROLE_KEY`, `LIVEKIT_API_SECRET`, `WORKER_AUTH_SECRET`, payment secrets, and `CRON_SECRET` set as server-only secrets (never `NEXT_PUBLIC_*`).
- [ ] Webhook signature verification verified with live provider secret (`FLUTTERWAVE_WEBHOOK_HASH` or `STRIPE_WEBHOOK_SECRET`).
- [ ] `PAYMENT_PROVIDER` set to `flutterwave` or `stripe` (not `sandbox`) before flipping `WELINGO_APP_MODE=LIVE`.
- [ ] Emergency translation kill switch and global daily/monthly provider spend caps tested in `/admin`.
- [ ] Two physical mobile phones tested over HTTPS with ordinary wired and Bluetooth earphones for both 1-on-1 and Group speech-to-speech translation.
# WeLingo
