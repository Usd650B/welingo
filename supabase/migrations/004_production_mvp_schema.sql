-- ==============================================================================
-- WeLingo Production MVP Schema Migration (004)
-- Additive, non-destructive migration completing all production MVP tables:
--   profiles (extended), user_preferences, wallets, wallet_ledger,
--   subscription_plans, subscriptions, payments, payment_events,
--   conversations, conversation_participants, conversation_invites,
--   conversation_sponsorships, translation_usage, usage_reservations,
--   business_inquiries, organizations, organization_members,
--   early_access_registrations, notification_preferences,
--   admin_roles, audit_logs, application_settings, email_deliveries.
--
-- Security guarantees:
--   - UUID primary keys, strict foreign keys, check constraints, and indexes.
--   - Row Level Security enabled on EVERY table; client direct balance writes
--     are revoked; all balance changes flow through SECURITY DEFINER RPCs.
--   - Zero raw conversation audio or conversation transcripts persisted.
--   - New accounts ALWAYS initialize with 0 translation seconds.
-- ==============================================================================

-- 1. Extend profiles with country, account_status, and last_seen
alter table public.profiles
  add column if not exists country text,
  add column if not exists account_status text not null default 'active'
    check (account_status in ('active', 'suspended', 'deleted')),
  add column if not exists last_login_at timestamptz;

-- 2. User preferences (separated cleanly from core identity)
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users on delete cascade,
  preferred_language text not null default 'en',
  voice_style text not null default 'natural' check (voice_style in ('natural', 'warm', 'clear')),
  playback_speed real not null default 1.0 check (playback_speed between 0.8 and 1.2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Notification & email consent preferences
create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users on delete cascade,
  product_notifications boolean not null default true,
  low_balance_alerts boolean not null default true,
  payment_receipts boolean not null default true,
  marketing_emails boolean not null default false,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Organizations (WeLingo Business custom-pricing accounts)
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_user_id uuid references auth.users on delete set null,
  negotiated_pricing_notes text not null default '',
  branded_qr_slug text unique,
  max_group_participants integer not null default 15 check (max_group_participants between 2 and 50),
  daily_spend_limit_seconds integer not null default 180000 check (daily_spend_limit_seconds >= 0),
  monthly_spend_limit_seconds integer not null default 3600000 check (monthly_spend_limit_seconds >= 0),
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  user_id uuid references auth.users on delete cascade,
  invited_email text not null,
  role text not null default 'employee' check (role in ('owner', 'admin', 'employee')),
  status text not null default 'invited' check (status in ('invited', 'active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, invited_email)
);

create index if not exists org_members_by_user on public.organization_members(user_id);

-- 5. Authoritative Wallets (integer seconds only; zero free starter balance)
create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('user', 'organization')),
  user_id uuid unique references auth.users on delete cascade,
  organization_id uuid unique references public.organizations on delete cascade,
  balance_seconds integer not null default 0 check (balance_seconds >= 0),
  reserved_seconds integer not null default 0 check (reserved_seconds >= 0),
  daily_limit_seconds integer not null default 36000 check (daily_limit_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (owner_type = 'user' and user_id is not null and organization_id is null) or
    (owner_type = 'organization' and organization_id is not null and user_id is null)
  ),
  check (reserved_seconds <= balance_seconds)
);

-- 6. Immutable Wallet Ledger (append-only financial audit log)
create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallets on delete restrict,
  transaction_type text not null check (
    transaction_type in (
      'purchased_minutes',
      'subscription_allocation',
      'translation_usage',
      'refund_adjustment',
      'expired_credit',
      'sponsored_usage',
      'business_allocation',
      'admin_adjustment'
    )
  ),
  seconds_delta integer not null,
  balance_after_seconds integer not null check (balance_after_seconds >= 0),
  amount_usd numeric(10, 2) not null default 0,
  reference_type text not null,
  reference_id text not null,
  description text not null default '',
  idempotency_key text unique not null,
  created_at timestamptz not null default now()
);

create index if not exists wallet_ledger_by_wallet on public.wallet_ledger(wallet_id, created_at desc);

-- 7. Authoritative Subscription Plans catalog (single source synced with lib/billing.ts)
create table if not exists public.subscription_plans (
  id text primary key,
  name text not null,
  price_usd numeric(10, 2),
  billing_interval text not null check (billing_interval in ('month', 'payg', 'custom')),
  included_seconds integer not null default 0 check (included_seconds >= 0),
  max_group_participants integer not null default 4 check (max_group_participants >= 2),
  is_recommended boolean not null default false,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.subscription_plans(id, name, price_usd, billing_interval, included_seconds, max_group_participants, is_recommended, is_active)
values
  ('payg', 'Pay As You Go', 0.15, 'payg', 0, 2, false, true),
  ('starter', 'Starter', 10.00, 'month', 4800, 4, false, true),
  ('plus', 'Plus', 25.00, 'month', 13200, 10, true, true),
  ('pro', 'Pro', 50.00, 'month', 30000, 10, false, true),
  ('business', 'Business', null, 'custom', 0, 25, false, true)
on conflict (id) do update
  set name = excluded.name,
      price_usd = excluded.price_usd,
      billing_interval = excluded.billing_interval,
      included_seconds = excluded.included_seconds,
      max_group_participants = excluded.max_group_participants,
      is_recommended = excluded.is_recommended,
      is_active = excluded.is_active,
      updated_at = now();

-- 8. Payments & Webhook Payment Events (wallet credits ONLY after verified confirmation)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete restrict,
  organization_id uuid references public.organizations on delete set null,
  provider text not null check (provider in ('flutterwave', 'stripe', 'sandbox')),
  provider_session_id text unique,
  provider_transaction_id text unique,
  kind text not null check (kind in ('payg_minutes', 'subscription_initial', 'subscription_renewal')),
  plan_id text references public.subscription_plans(id),
  amount_usd numeric(10, 2) not null check (amount_usd >= 3.00),
  currency text not null default 'USD',
  minutes_to_credit integer not null check (minutes_to_credit > 0),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'failed', 'cancelled', 'refunded')),
  checkout_url text,
  failure_reason text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payments_by_user on public.payments(user_id, created_at desc);
create index if not exists payments_by_status on public.payments(status, created_at desc);

create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments on delete set null,
  provider text not null,
  provider_event_id text unique not null,
  event_type text not null,
  signature_verified boolean not null default false,
  processing_status text not null default 'received' check (processing_status in ('received', 'processed', 'ignored', 'failed')),
  error_message text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists payment_events_by_status on public.payment_events(processing_status, created_at desc);

-- 9. Conversations, Participants, Invites & Sponsorships (normalized operational tables)
create table if not exists public.conversations (
  id uuid primary key references public.rooms(id) on delete cascade,
  mode text not null check (mode in ('duo', 'group')),
  host_user_id uuid not null references auth.users on delete cascade,
  organization_id uuid references public.organizations on delete set null,
  max_participants integer not null check (max_participants >= 2),
  state text not null default 'WAITING',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_participants (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  display_name text not null,
  preferred_language text not null,
  is_guest boolean not null default false,
  status text not null default 'joined' check (status in ('joined', 'left', 'removed')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  unique (conversation_id, user_id)
);

create table if not exists public.conversation_invites (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  created_by uuid not null references auth.users on delete cascade,
  token_hash text unique not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.conversation_sponsorships (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  sponsor_wallet_id uuid not null references public.wallets on delete cascade,
  sponsor_user_id uuid not null references auth.users on delete cascade,
  beneficiary_user_id uuid references auth.users on delete cascade,
  scope text not null default 'conversation' check (scope in ('conversation', 'participant')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists conv_sponsorship_by_conv on public.conversation_sponsorships(conversation_id, active);

-- 10. Usage Reservations & Translation Usage (customer billing + provider cost tracking)
create table if not exists public.usage_reservations (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.rooms(id) on delete cascade,
  wallet_id uuid not null references public.wallets on delete cascade,
  listener_user_id uuid not null references auth.users on delete cascade,
  turn_id text not null,
  reserved_seconds integer not null check (reserved_seconds > 0),
  status text not null default 'reserved' check (status in ('reserved', 'finalized', 'released')),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  unique (wallet_id, turn_id, listener_user_id)
);

create index if not exists usage_res_active on public.usage_reservations(status, expires_at);

create table if not exists public.translation_usage (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.rooms(id) on delete cascade,
  wallet_id uuid not null references public.wallets on delete restrict,
  speaker_user_id uuid references auth.users on delete set null,
  listener_user_id uuid references auth.users on delete set null,
  source_language text not null,
  target_language text not null,
  active_speech_seconds integer not null check (active_speech_seconds >= 0),
  billed_seconds integer not null check (billed_seconds >= 0),
  estimated_provider_cost_usd numeric(10, 5) not null default 0,
  idempotency_key text unique not null,
  created_at timestamptz not null default now()
);

create index if not exists translation_usage_by_date on public.translation_usage(created_at desc);

-- 11. Admin Roles, Audit Logs, Application Settings & Email Delivery Deduplication
create table if not exists public.admin_roles (
  user_id uuid primary key references auth.users on delete cascade,
  role text not null check (role in ('super_admin', 'ops_admin', 'sales_admin')),
  granted_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users on delete set null,
  actor_email text,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_by_date on public.audit_logs(created_at desc);

create table if not exists public.application_settings (
  id integer primary key default 1 check (id = 1),
  app_mode text not null default 'LIVE'
    check (app_mode in ('PRELAUNCH', 'PRIVATE_BETA', 'LIVE', 'MAINTENANCE')),
  launch_date_tz timestamptz not null default '2027-01-01T00:00:00+03:00',
  launch_timezone text not null default 'Africa/Dar_es_Salaam',
  early_access_capacity integer not null default 10000 check (early_access_capacity > 0),
  emergency_translation_shutdown boolean not null default false,
  payg_group_enabled boolean not null default false,
  max_conversation_duration_minutes integer not null default 120 check (max_conversation_duration_minutes between 10 and 480),
  global_daily_provider_spend_cap_usd numeric(10, 2) not null default 250.00,
  global_monthly_provider_spend_cap_usd numeric(10, 2) not null default 5000.00,
  enabled_languages text[] not null default array['sw', 'en', 'fr', 'ar', 'pt'],
  updated_by uuid references auth.users on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.application_settings(id) values (1) on conflict (id) do nothing;

create table if not exists public.email_deliveries (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text unique not null,
  recipient_email text not null,
  template text not null,
  provider text not null,
  status text not null check (status in ('sent', 'failed', 'skipped')),
  error_message text,
  created_at timestamptz not null default now()
);

-- 12. Strict Row Level Security on EVERY new table
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_preferences',
    'notification_preferences',
    'organizations',
    'organization_members',
    'wallets',
    'wallet_ledger',
    'subscription_plans',
    'payments',
    'payment_events',
    'conversations',
    'conversation_participants',
    'conversation_invites',
    'conversation_sponsorships',
    'usage_reservations',
    'translation_usage',
    'admin_roles',
    'audit_logs',
    'application_settings',
    'email_deliveries'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Read-only policies for authenticated users on their own data ONLY
grant select on public.subscription_plans to anon, authenticated;
drop policy if exists public_read_plans on public.subscription_plans;
create policy public_read_plans
  on public.subscription_plans for select to anon, authenticated
  using (is_active = true);

grant select on public.user_preferences, public.notification_preferences, public.wallets, public.payments, public.organization_members to authenticated;

drop policy if exists own_user_prefs_read on public.user_preferences;
create policy own_user_prefs_read
  on public.user_preferences for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_notif_prefs_read on public.notification_preferences;
create policy own_notif_prefs_read
  on public.notification_preferences for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_wallet_read on public.wallets;
create policy own_wallet_read
  on public.wallets for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_payments_read on public.payments;
create policy own_payments_read
  on public.payments for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_org_membership_read on public.organization_members;
create policy own_org_membership_read
  on public.organization_members for select to authenticated
  using (user_id = (select auth.uid()));

-- 13. Ensure auth user sync automatically creates a 0-second wallet & preference rows
create or replace function public.sync_auth_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  full_name text := coalesce(meta->>'full_name', meta->>'name', split_part(coalesce(new.email, ''), '@', 1));
  pic text := coalesce(meta->>'avatar_url', meta->>'picture');
begin
  insert into public.profiles(id, display_name, email, avatar_url, is_guest, wallet_seconds, account_status, last_login_at)
  values (
    new.id,
    nullif(trim(full_name), ''),
    new.email,
    pic,
    coalesce(new.is_anonymous, false),
    0,
    'active',
    now()
  )
  on conflict (id) do update
    set display_name = coalesce(public.profiles.display_name, excluded.display_name),
        email = coalesce(excluded.email, public.profiles.email),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
        is_guest = excluded.is_guest,
        last_login_at = now(),
        updated_at = now();

  insert into public.wallets(owner_type, user_id, balance_seconds, reserved_seconds)
  values ('user', new.id, 0, 0)
  on conflict (user_id) do nothing;

  insert into public.notification_preferences(user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end $$;

-- 14. Atomic, Idempotent Payment Confirmation -> Wallet Credit RPC
create or replace function public.confirm_payment_and_credit_wallet(
  p_payment_id uuid,
  p_provider_tx_id text,
  p_idempotency_key text
)
returns table(credited boolean, balance_seconds integer, seconds_added integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay record;
  v_wallet_id uuid;
  v_seconds integer;
  v_next_balance integer;
  v_tx_type text;
begin
  select * into v_pay
  from public.payments
  where id = p_payment_id
  for update;

  if not found then
    return query select false, 0, 0;
    return;
  end if;

  -- Idempotent guard: already confirmed
  if v_pay.status = 'confirmed' then
    select w.balance_seconds into v_next_balance from public.wallets w where w.user_id = v_pay.user_id;
    return query select false, coalesce(v_next_balance, 0), 0;
    return;
  end if;

  if v_pay.status not in ('pending') then
    return query select false, 0, 0;
    return;
  end if;

  v_seconds := v_pay.minutes_to_credit * 60;
  v_tx_type := case
    when v_pay.kind = 'payg_minutes' then 'purchased_minutes'
    else 'subscription_allocation'
  end;

  insert into public.wallets(owner_type, user_id, balance_seconds, reserved_seconds)
  values ('user', v_pay.user_id, 0, 0)
  on conflict (user_id) do nothing;

  select id into v_wallet_id from public.wallets where user_id = v_pay.user_id for update;

  update public.wallets
  set balance_seconds = balance_seconds + v_seconds, updated_at = now()
  where id = v_wallet_id
  returning wallets.balance_seconds into v_next_balance;

  -- Mirror onto profiles.wallet_seconds for fast reads
  update public.profiles
  set wallet_seconds = v_next_balance,
      plan_id = coalesce(v_pay.plan_id, plan_id),
      updated_at = now()
  where id = v_pay.user_id;

  update public.payments
  set status = 'confirmed',
      provider_transaction_id = coalesce(p_provider_tx_id, provider_transaction_id),
      confirmed_at = now(),
      updated_at = now()
  where id = p_payment_id;

  insert into public.wallet_ledger(
    wallet_id, transaction_type, seconds_delta, balance_after_seconds,
    amount_usd, reference_type, reference_id, description, idempotency_key
  )
  values (
    v_wallet_id, v_tx_type, v_seconds, v_next_balance,
    v_pay.amount_usd, 'payment', v_pay.id::text,
    format('Confirmed %s (%s min)', v_pay.kind, v_pay.minutes_to_credit),
    p_idempotency_key
  );

  insert into public.wallet_transactions(
    user_id, kind, amount_usd, seconds_delta, balance_after_seconds, description, external_payment_id
  )
  values (
    v_pay.user_id,
    case when v_pay.kind = 'payg_minutes' then 'payg_purchase' else 'subscription_credit' end,
    v_pay.amount_usd,
    v_seconds,
    v_next_balance,
    format('Confirmed %s (%s min)', v_pay.kind, v_pay.minutes_to_credit),
    coalesce(p_provider_tx_id, v_pay.id::text)
  );

  return query select true, v_next_balance, v_seconds;
end $$;

revoke all on function public.confirm_payment_and_credit_wallet(uuid, text, text) from public, anon, authenticated;
grant execute on function public.confirm_payment_and_credit_wallet(uuid, text, text) to service_role;

-- 15. Atomic Early-Access Capacity Guard RPC
create or replace function public.register_early_access_atomic(
  p_user_id uuid,
  p_full_name text,
  p_email text,
  p_preferred_language text,
  p_country text
)
returns table(registered boolean, already_registered boolean, capacity_full boolean, record_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing uuid;
  v_count integer;
  v_cap integer;
  v_new_id uuid;
begin
  perform pg_advisory_xact_lock(920270101);

  select id into v_existing
  from public.early_access_registrations
  where email = lower(trim(p_email))
  limit 1;

  if found then
    return query select true, true, false, v_existing;
    return;
  end if;

  select early_access_capacity into v_cap from public.application_settings where id = 1;
  select count(*) into v_count from public.early_access_registrations;

  if v_count >= coalesce(v_cap, 10000) then
    return query select false, false, true, null::uuid;
    return;
  end if;

  insert into public.early_access_registrations(user_id, full_name, email, preferred_language, country)
  values (p_user_id, coalesce(p_full_name, ''), lower(trim(p_email)), p_preferred_language, coalesce(p_country, ''))
  returning id into v_new_id;

  return query select true, false, false, v_new_id;
end $$;

revoke all on function public.register_early_access_atomic(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_early_access_atomic(uuid, text, text, text, text) to service_role;
