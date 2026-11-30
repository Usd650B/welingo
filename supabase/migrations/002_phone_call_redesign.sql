-- Additive, non-destructive migration for the simplified WeLingo experience.
-- Preserves all existing user accounts, registration data, pricing, rooms,
-- and security policies while adding Google profile fields, preferred language,
-- subscription plans, atomic minute wallets, and stream usage metering.

alter table public.profiles
  add column if not exists email text,
  add column if not exists avatar_url text,
  add column if not exists preferred_language text,
  add column if not exists voice_style text not null default 'natural',
  add column if not exists notifications_enabled boolean not null default true,
  add column if not exists plan_id text not null default 'payg',
  add column if not exists wallet_seconds integer not null default 1200,
  add column if not exists is_guest boolean not null default true;

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users on delete cascade,
  plan_id text not null default 'payg',
  status text not null default 'active',
  monthly_minutes integer not null default 0,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  external_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('subscription_credit', 'payg_purchase', 'usage_debit', 'adjustment')),
  amount_usd numeric(10, 2) not null default 0,
  seconds_delta integer not null,
  balance_after_seconds integer not null,
  description text not null,
  room_id uuid references public.rooms on delete set null,
  external_payment_id text,
  created_at timestamptz not null default now()
);

create index if not exists wallet_tx_by_user on public.wallet_transactions(user_id, created_at desc);

create table if not exists public.translation_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  creator_user_id uuid not null references auth.users on delete cascade,
  active_speech_seconds integer not null check (active_speech_seconds >= 0),
  distinct_translated_streams integer not null check (distinct_translated_streams >= 0),
  billable_seconds integer not null check (billable_seconds >= 0),
  created_at timestamptz not null default now()
);

create index if not exists usage_ledger_by_creator on public.translation_usage_ledger(creator_user_id, created_at desc);

-- Strict RLS: only service_role mutates balances; users may read their own records
do $$
declare
  t text;
begin
  foreach t in array array['subscriptions', 'wallet_transactions', 'translation_usage_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.profiles, public.subscriptions, public.wallet_transactions to authenticated;

drop policy if exists own_profile_read on public.profiles;
create policy own_profile_read
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists own_subscription_read on public.subscriptions;
create policy own_subscription_read
  on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_wallet_tx_read on public.wallet_transactions;
create policy own_wallet_tx_read
  on public.wallet_transactions for select to authenticated
  using (user_id = (select auth.uid()));

-- Automatically hydrate Google OAuth profile metadata upon sign-in/sign-up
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
  insert into public.profiles(id, display_name, email, avatar_url, is_guest)
  values (
    new.id,
    nullif(trim(full_name), ''),
    new.email,
    pic,
    coalesce(new.is_anonymous, false)
  )
  on conflict (id) do update
    set display_name = coalesce(public.profiles.display_name, excluded.display_name),
        email = coalesce(excluded.email, public.profiles.email),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
        is_guest = excluded.is_guest,
        updated_at = now();
  return new;
end $$;

drop trigger if exists on_auth_user_sync_profile on auth.users;
create trigger on_auth_user_sync_profile
  after insert or update on auth.users
  for each row execute function public.sync_auth_profile();

-- Atomic wallet debit preventing overspending under concurrent worker updates
create or replace function public.consume_translation_seconds(
  p_user_id uuid,
  p_room_id uuid,
  p_active_seconds integer,
  p_streams integer
)
returns table(allowed boolean, remaining_seconds integer, billed_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_billable integer := greatest(0, p_active_seconds * p_streams);
  v_current integer;
  v_next integer;
begin
  select wallet_seconds into v_current
  from public.profiles
  where id = p_user_id
  for update;

  if v_current is null then
    return query select false, 0, 0;
    return;
  end if;

  if v_billable = 0 then
    return query select (v_current > 0), v_current, 0;
    return;
  end if;

  if v_current <= 0 then
    return query select false, 0, 0;
    return;
  end if;

  v_next := greatest(0, v_current - v_billable);
  update public.profiles
  set wallet_seconds = v_next, updated_at = now()
  where id = p_user_id;

  insert into public.translation_usage_ledger(
    room_id, creator_user_id, active_speech_seconds, distinct_translated_streams, billable_seconds
  )
  values (p_room_id, p_user_id, p_active_seconds, p_streams, v_current - v_next);

  return query select (v_next > 0), v_next, (v_current - v_next);
end $$;

revoke all on function public.consume_translation_seconds(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_translation_seconds(uuid, uuid, integer, integer) to service_role;

-- Atomic wallet credit for subscriptions and Pay As You Go purchases
create or replace function public.credit_wallet_seconds(
  p_user_id uuid,
  p_kind text,
  p_amount_usd numeric,
  p_seconds integer,
  p_description text,
  p_plan_id text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
begin
  update public.profiles
  set wallet_seconds = wallet_seconds + p_seconds,
      plan_id = coalesce(p_plan_id, plan_id),
      updated_at = now()
  where id = p_user_id
  returning wallet_seconds into v_next;

  insert into public.wallet_transactions(
    user_id, kind, amount_usd, seconds_delta, balance_after_seconds, description
  )
  values (p_user_id, p_kind, p_amount_usd, p_seconds, v_next, p_description);

  return v_next;
end $$;

revoke all on function public.credit_wallet_seconds(uuid, text, numeric, integer, text, text) from public, anon, authenticated;
grant execute on function public.credit_wallet_seconds(uuid, text, numeric, integer, text, text) to service_role;
