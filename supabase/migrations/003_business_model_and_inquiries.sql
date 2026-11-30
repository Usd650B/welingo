-- Additive, non-destructive migration:
-- 1. Sets default wallet_seconds = 0 for NEW accounts (zero free minutes)
--    without modifying any existing purchased customer balances.
-- 2. Adds shared company wallets for WeLingo Business (custom pricing).
-- 3. Adds secure business_inquiries and early_access_registrations tables with RLS.
-- 4. Adds atomic idempotency keys & spending guardrails on translation usage metering.

-- Zero free minutes for newly created accounts (preserves existing rows untouched)
alter table public.profiles
  alter column wallet_seconds set default 0;

alter table public.profiles
  add column if not exists company_wallet_id uuid,
  add column if not exists daily_spend_limit_seconds integer not null default 36000;

-- Ensure wallet_seconds is never negative
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_wallet_seconds_nonnegative'
  ) then
    alter table public.profiles
      add constraint profiles_wallet_seconds_nonnegative check (wallet_seconds >= 0);
  end if;
end $$;

-- Shared Business Company Wallets (Custom pricing managed via Sales)
create table if not exists public.company_wallets (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  owner_user_id uuid references auth.users on delete set null,
  wallet_seconds integer not null default 0 check (wallet_seconds >= 0),
  branded_qr_slug text unique,
  daily_spend_limit_seconds integer not null default 180000,
  status text not null default 'active' check (status in ('active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.company_members (
  company_wallet_id uuid not null references public.company_wallets on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'employee' check (role in ('admin', 'employee')),
  created_at timestamptz not null default now(),
  primary key (company_wallet_id, user_id)
);

-- Business sales inquiries ("Talk to sales")
create table if not exists public.business_inquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete set null,
  full_name text not null,
  company_name text not null,
  work_email text not null,
  country text not null,
  phone_or_whatsapp text not null,
  employee_estimate text not null,
  business_needs text not null,
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'closed')),
  confirmation_email_sent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists business_inquiries_created_idx
  on public.business_inquiries(created_at desc);

-- Prelaunch early-access registrations
create table if not exists public.early_access_registrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete set null,
  full_name text not null default '',
  email text not null unique,
  preferred_language text,
  country text not null default '',
  confirmation_email_sent boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists early_access_created_idx
  on public.early_access_registrations(created_at desc);

-- Idempotent & sponsor-aware usage ledger
alter table public.translation_usage_ledger
  add column if not exists payer_user_id uuid references auth.users on delete set null,
  add column if not exists company_wallet_id uuid references public.company_wallets on delete set null,
  add column if not exists idempotency_key text;

create unique index if not exists usage_ledger_idempotency_uq
  on public.translation_usage_ledger(idempotency_key)
  where idempotency_key is not null;

-- Strict Row Level Security on all new tables
do $$
declare
  t text;
begin
  foreach t in array array[
    'company_wallets',
    'company_members',
    'business_inquiries',
    'early_access_registrations'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.business_inquiries, public.company_members to authenticated;

drop policy if exists own_business_inquiries_read on public.business_inquiries;
create policy own_business_inquiries_read
  on public.business_inquiries for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_company_membership_read on public.company_members;
create policy own_company_membership_read
  on public.company_members for select to authenticated
  using (user_id = (select auth.uid()));

-- Ensure auth profile sync creates new users with explicit 0 free minutes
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
  insert into public.profiles(id, display_name, email, avatar_url, is_guest, wallet_seconds)
  values (
    new.id,
    nullif(trim(full_name), ''),
    new.email,
    pic,
    coalesce(new.is_anonymous, false),
    0
  )
  on conflict (id) do update
    set display_name = coalesce(public.profiles.display_name, excluded.display_name),
        email = coalesce(excluded.email, public.profiles.email),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
        is_guest = excluded.is_guest,
        updated_at = now();
  return new;
end $$;

-- Atomic, idempotent wallet deduction preventing negative balances & duplicate charges
create or replace function public.consume_translation_seconds_v2(
  p_payer_user_id uuid,
  p_room_id uuid,
  p_active_seconds integer,
  p_streams integer,
  p_idempotency_key text default null
)
returns table(allowed boolean, remaining_seconds integer, billed_seconds integer, deduplicated boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_billable integer := greatest(0, p_active_seconds * p_streams);
  v_current integer;
  v_company_id uuid;
  v_next integer;
  v_existing integer;
begin
  if p_idempotency_key is not null then
    select billable_seconds into v_existing
    from public.translation_usage_ledger
    where idempotency_key = p_idempotency_key
    limit 1;

    if found then
      select wallet_seconds into v_current from public.profiles where id = p_payer_user_id;
      return query select (coalesce(v_current, 0) > 0), coalesce(v_current, 0), 0, true;
      return;
    end if;
  end if;

  select wallet_seconds, company_wallet_id
  into v_current, v_company_id
  from public.profiles
  where id = p_payer_user_id
  for update;

  if v_current is null then
    return query select false, 0, 0, false;
    return;
  end if;

  -- If member belongs to an active shared Business company wallet, debit company wallet first
  if v_company_id is not null then
    select wallet_seconds into v_current
    from public.company_wallets
    where id = v_company_id and status = 'active'
    for update;

    if v_current is not null then
      if v_billable = 0 then
        return query select (v_current > 0), v_current, 0, false;
        return;
      end if;
      if v_current <= 0 then
        return query select false, 0, 0, false;
        return;
      end if;

      v_next := greatest(0, v_current - v_billable);
      update public.company_wallets
      set wallet_seconds = v_next, updated_at = now()
      where id = v_company_id;

      insert into public.translation_usage_ledger(
        room_id, creator_user_id, payer_user_id, company_wallet_id,
        active_speech_seconds, distinct_translated_streams, billable_seconds, idempotency_key
      )
      values (
        p_room_id, p_payer_user_id, p_payer_user_id, v_company_id,
        p_active_seconds, p_streams, v_current - v_next, p_idempotency_key
      );

      return query select (v_next > 0), v_next, (v_current - v_next), false;
      return;
    end if;
  end if;

  if v_billable = 0 then
    return query select (v_current > 0), v_current, 0, false;
    return;
  end if;

  if v_current <= 0 then
    return query select false, 0, 0, false;
    return;
  end if;

  v_next := greatest(0, v_current - v_billable);
  update public.profiles
  set wallet_seconds = v_next, updated_at = now()
  where id = p_payer_user_id;

  insert into public.translation_usage_ledger(
    room_id, creator_user_id, payer_user_id,
    active_speech_seconds, distinct_translated_streams, billable_seconds, idempotency_key
  )
  values (
    p_room_id, p_payer_user_id, p_payer_user_id,
    p_active_seconds, p_streams, v_current - v_next, p_idempotency_key
  );

  return query select (v_next > 0), v_next, (v_current - v_next), false;
end $$;

revoke all on function public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text) to service_role;
