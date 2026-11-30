-- ==============================================================================
-- WeLingo Production Hardening Migration (005)
-- Fixes P0/P1 post-deployment bugs atomically and non-destructively:
--   1. Adds persistent `translation_errors` table for serverless worker telemetry.
--   2. Updates `confirm_payment_and_credit_wallet` to also upsert `subscriptions`.
--   3. Adds `reserve_translation_seconds_v1` RPC backed by `wallets`,
--      `usage_reservations`, `application_settings`, and global spend caps.
--   4. Updates `consume_translation_seconds_v2` to atomically debit
--      `wallets.balance_seconds` (mirroring `profiles.wallet_seconds`),
--      support `organizations` shared wallets, enforce daily limits, finalize
--      reservations, and record `wallet_ledger` + `translation_usage`.
--   5. Adds `cleanup_expired_state` RPC for serverless cron / retention sweeps.
--   6. Adds `get_provider_usage_summary` RPC for fast admin & spend-cap reads.
-- ==============================================================================

-- 1. Persistent worker translation error log (replaces serverless RAM array)
create table if not exists public.translation_errors (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms(id) on delete set null,
  code text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists translation_errors_by_date
  on public.translation_errors(created_at desc);

alter table public.translation_errors enable row level security;
revoke all on public.translation_errors from public, anon, authenticated;
grant all on public.translation_errors to service_role;

-- Allow subscription rows to store provider customer/subscription IDs for cancellation & renewal
alter table public.subscriptions
  add column if not exists provider text,
  add column if not exists external_customer_id text;

-- 2. Upgrade `confirm_payment_and_credit_wallet` so Personal subscriptions also persist in `subscriptions`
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

  if v_pay.status = 'confirmed' then
    select w.balance_seconds into v_next_balance
    from public.wallets w
    where w.user_id = v_pay.user_id;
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

  select id into v_wallet_id
  from public.wallets
  where user_id = v_pay.user_id
  for update;

  update public.wallets
  set balance_seconds = balance_seconds + v_seconds,
      updated_at = now()
  where id = v_wallet_id
  returning wallets.balance_seconds into v_next_balance;

  update public.profiles
  set wallet_seconds = v_next_balance,
      plan_id = coalesce(v_pay.plan_id, plan_id),
      updated_at = now()
  where id = v_pay.user_id;

  if v_pay.plan_id is not null and v_pay.plan_id <> 'payg' then
    insert into public.subscriptions(
      user_id,
      plan_id,
      status,
      monthly_minutes,
      current_period_start,
      current_period_end,
      provider,
      external_subscription_id,
      updated_at
    )
    values (
      v_pay.user_id,
      v_pay.plan_id,
      'active',
      v_pay.minutes_to_credit,
      now(),
      now() + interval '1 month',
      v_pay.provider,
      coalesce(p_provider_tx_id, v_pay.provider_session_id),
      now()
    )
    on conflict (user_id) do update
      set plan_id = excluded.plan_id,
          status = 'active',
          monthly_minutes = excluded.monthly_minutes,
          current_period_start = now(),
          current_period_end = now() + interval '1 month',
          provider = excluded.provider,
          external_subscription_id = coalesce(excluded.external_subscription_id, public.subscriptions.external_subscription_id),
          updated_at = now();
  end if;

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
  )
  on conflict (idempotency_key) do nothing;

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

-- 3. Release expired usage reservations atomically & return count released
create or replace function public.release_expired_usage_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_released integer := 0;
  v_row record;
begin
  for v_row in
    select id, wallet_id, reserved_seconds
    from public.usage_reservations
    where status = 'reserved'
      and expires_at <= now()
    for update skip locked
  loop
    update public.usage_reservations
    set status = 'released', finalized_at = now()
    where id = v_row.id;

    update public.wallets
    set reserved_seconds = greatest(0, reserved_seconds - v_row.reserved_seconds),
        updated_at = now()
    where id = v_row.wallet_id;

    v_released := v_released + 1;
  end loop;

  return v_released;
end $$;

revoke all on function public.release_expired_usage_reservations() from public, anon, authenticated;
grant execute on function public.release_expired_usage_reservations() to service_role;

-- 4. Atomic Pre-Flight Translation Reservation RPC backed by Supabase `wallets` & `usage_reservations`
create or replace function public.reserve_translation_seconds_v1(
  p_payer_user_id uuid,
  p_room_id uuid,
  p_turn_id text,
  p_listener_user_id uuid,
  p_reserve_seconds integer default 30
)
returns table(allowed boolean, reserved_seconds integer, available_seconds integer, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings record;
  v_daily_cost numeric(12, 5);
  v_monthly_cost numeric(12, 5);
  v_wallet record;
  v_org_wallet_id uuid;
  v_existing record;
  v_want integer := greatest(1, least(180, coalesce(p_reserve_seconds, 30)));
  v_available integer;
  v_reserve integer;
begin
  -- Clean any expired holds before evaluating available balance
  perform public.release_expired_usage_reservations();

  select
    emergency_translation_shutdown,
    global_daily_provider_spend_cap_usd,
    global_monthly_provider_spend_cap_usd
  into v_settings
  from public.application_settings
  where id = 1;

  if coalesce(v_settings.emergency_translation_shutdown, false) then
    return query select false, 0, 0, 'Translation is temporarily paused by system administrators.'::text;
    return;
  end if;

  select
    coalesce(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0)
  into v_daily_cost, v_monthly_cost
  from public.translation_usage;

  if v_daily_cost >= coalesce(v_settings.global_daily_provider_spend_cap_usd, 250)
     or v_monthly_cost >= coalesce(v_settings.global_monthly_provider_spend_cap_usd, 5000) then
    return query select false, 0, 0, 'Translation temporarily unavailable due to system spend protection.'::text;
    return;
  end if;

  -- Prefer an active funded Business organization wallet if the payer is an active org member
  select w.id into v_org_wallet_id
  from public.organization_members om
  join public.organizations o on o.id = om.organization_id and o.status = 'active'
  join public.wallets w on w.organization_id = o.id and w.owner_type = 'organization'
  where om.user_id = p_payer_user_id
    and om.status = 'active'
    and (w.balance_seconds - w.reserved_seconds) > 0
  order by w.balance_seconds desc
  limit 1;

  if v_org_wallet_id is not null then
    select * into v_wallet from public.wallets where id = v_org_wallet_id for update;
  else
    insert into public.wallets(owner_type, user_id, balance_seconds, reserved_seconds)
    values (
      'user',
      p_payer_user_id,
      coalesce((select p.wallet_seconds from public.profiles p where p.id = p_payer_user_id), 0),
      0
    )
    on conflict (user_id) do nothing;

    select * into v_wallet
    from public.wallets
    where user_id = p_payer_user_id and owner_type = 'user'
    for update;
  end if;

  if not found then
    return query select false, 0, 0, 'Wallet not found.'::text;
    return;
  end if;

  -- Idempotent return if reservation already exists for this turn & listener
  select ur.reserved_seconds into v_existing
  from public.usage_reservations ur
  where ur.wallet_id = v_wallet.id
    and ur.turn_id = p_turn_id
    and ur.listener_user_id = p_listener_user_id
    and ur.status = 'reserved';

  if found then
    return query select
      true,
      v_existing.reserved_seconds,
      greatest(0, v_wallet.balance_seconds - v_wallet.reserved_seconds),
      null::text;
    return;
  end if;

  v_available := greatest(0, v_wallet.balance_seconds - v_wallet.reserved_seconds);
  if v_available <= 0 then
    return query select false, 0, 0, 'Insufficient translation minutes.'::text;
    return;
  end if;

  v_reserve := least(v_want, v_available);

  insert into public.usage_reservations(
    conversation_id, wallet_id, listener_user_id, turn_id, reserved_seconds, status, expires_at
  )
  values (
    p_room_id, v_wallet.id, p_listener_user_id, p_turn_id, v_reserve, 'reserved', now() + interval '5 minutes'
  )
  on conflict (wallet_id, turn_id, listener_user_id) do update
    set reserved_seconds = excluded.reserved_seconds,
        status = 'reserved',
        expires_at = excluded.expires_at,
        finalized_at = null;

  update public.wallets
  set reserved_seconds = least(balance_seconds, reserved_seconds + v_reserve),
      updated_at = now()
  where id = v_wallet.id
  returning balance_seconds, reserved_seconds into v_wallet.balance_seconds, v_wallet.reserved_seconds;

  return query select
    true,
    v_reserve,
    greatest(0, v_wallet.balance_seconds - v_wallet.reserved_seconds),
    null::text;
end $$;

revoke all on function public.reserve_translation_seconds_v1(uuid, uuid, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_translation_seconds_v1(uuid, uuid, text, uuid, integer) to service_role;

-- 5. Upgrade `consume_translation_seconds_v2` to atomically debit `public.wallets` + mirror `profiles` + finalize reservations + enforce daily spend limits
drop function if exists public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text);

create or replace function public.consume_translation_seconds_v2(
  p_payer_user_id uuid,
  p_room_id uuid,
  p_active_seconds integer,
  p_streams integer,
  p_idempotency_key text default null,
  p_turn_id text default null,
  p_listener_user_id uuid default null,
  p_source_language text default 'auto',
  p_target_language text default 'multi'
)
returns table(allowed boolean, remaining_seconds integer, billed_seconds integer, deduplicated boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shutdown boolean := false;
  v_billable integer := greatest(0, coalesce(p_active_seconds, 0) * coalesce(p_streams, 0));
  v_wallet record;
  v_org_wallet_id uuid;
  v_daily_used integer := 0;
  v_daily_remaining integer;
  v_deducted integer := 0;
  v_next integer := 0;
  v_provider_cost numeric(10, 5);
  v_idem text := coalesce(nullif(trim(p_idempotency_key), ''), gen_random_uuid()::text);
  v_res_row record;
begin
  select coalesce(emergency_translation_shutdown, false)
  into v_shutdown
  from public.application_settings
  where id = 1;

  if v_shutdown then
    return query select false, 0, 0, false;
    return;
  end if;

  -- Idempotency check across both usage tables
  if p_idempotency_key is not null and (
    exists (select 1 from public.translation_usage where idempotency_key = p_idempotency_key)
    or exists (select 1 from public.translation_usage_ledger where idempotency_key = p_idempotency_key)
  ) then
    select coalesce(w.balance_seconds, p.wallet_seconds, 0)
    into v_next
    from public.profiles p
    left join public.wallets w on w.user_id = p.id and w.owner_type = 'user'
    where p.id = p_payer_user_id;
    return query select (coalesce(v_next, 0) > 0), coalesce(v_next, 0), 0, true;
    return;
  end if;

  -- Resolve active funded organization wallet first (WeLingo Business), then personal wallet
  select w.id into v_org_wallet_id
  from public.organization_members om
  join public.organizations o on o.id = om.organization_id and o.status = 'active'
  join public.wallets w on w.organization_id = o.id and w.owner_type = 'organization'
  where om.user_id = p_payer_user_id
    and om.status = 'active'
    and w.balance_seconds > 0
  order by w.balance_seconds desc
  limit 1;

  if v_org_wallet_id is not null then
    select * into v_wallet from public.wallets where id = v_org_wallet_id for update;
  else
    insert into public.wallets(owner_type, user_id, balance_seconds, reserved_seconds)
    values (
      'user',
      p_payer_user_id,
      coalesce((select p.wallet_seconds from public.profiles p where p.id = p_payer_user_id), 0),
      0
    )
    on conflict (user_id) do nothing;

    select * into v_wallet
    from public.wallets
    where user_id = p_payer_user_id and owner_type = 'user'
    for update;
  end if;

  if not found then
    return query select false, 0, 0, false;
    return;
  end if;

  -- Finalize matching pre-flight reservations for this turn & release reserved seconds
  if p_turn_id is not null then
    for v_res_row in
      select id, reserved_seconds
      from public.usage_reservations
      where wallet_id = v_wallet.id
        and turn_id = p_turn_id
        and status = 'reserved'
        and (p_listener_user_id is null or listener_user_id = p_listener_user_id)
      for update
    loop
      update public.usage_reservations
      set status = 'finalized', finalized_at = now()
      where id = v_res_row.id;

      v_wallet.reserved_seconds := greatest(0, v_wallet.reserved_seconds - v_res_row.reserved_seconds);
    end loop;

    update public.wallets
    set reserved_seconds = v_wallet.reserved_seconds,
        updated_at = now()
    where id = v_wallet.id;
  end if;

  if v_billable = 0 then
    return query select (v_wallet.balance_seconds > 0), v_wallet.balance_seconds, 0, false;
    return;
  end if;

  if v_wallet.balance_seconds <= 0 then
    return query select false, 0, 0, false;
    return;
  end if;

  select coalesce(sum(billed_seconds), 0)
  into v_daily_used
  from public.translation_usage
  where wallet_id = v_wallet.id
    and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';

  v_daily_remaining := greatest(0, coalesce(v_wallet.daily_limit_seconds, 36000) - v_daily_used);
  if v_daily_remaining <= 0 then
    return query select false, v_wallet.balance_seconds, 0, false;
    return;
  end if;

  v_deducted := least(v_wallet.balance_seconds, v_billable, v_daily_remaining);
  v_next := greatest(0, v_wallet.balance_seconds - v_deducted);
  v_provider_cost := round((v_deducted * 0.000533)::numeric, 5);

  update public.wallets
  set balance_seconds = v_next,
      reserved_seconds = least(reserved_seconds, v_next),
      updated_at = now()
  where id = v_wallet.id;

  if v_wallet.owner_type = 'user' then
    update public.profiles
    set wallet_seconds = v_next,
        updated_at = now()
    where id = p_payer_user_id;
  end if;

  insert into public.wallet_ledger(
    wallet_id, transaction_type, seconds_delta, balance_after_seconds,
    amount_usd, reference_type, reference_id, description, idempotency_key
  )
  values (
    v_wallet.id,
    'translation_usage',
    -v_deducted,
    v_next,
    0,
    'room',
    p_room_id::text,
    format('Translation usage (%s sec x %s streams)', p_active_seconds, p_streams),
    'usage:' || v_idem
  )
  on conflict (idempotency_key) do nothing;

  insert into public.translation_usage(
    conversation_id, wallet_id, speaker_user_id, listener_user_id,
    source_language, target_language, active_speech_seconds,
    billed_seconds, estimated_provider_cost_usd, idempotency_key
  )
  values (
    p_room_id,
    v_wallet.id,
    p_payer_user_id,
    p_listener_user_id,
    coalesce(nullif(p_source_language, ''), 'auto'),
    coalesce(nullif(p_target_language, ''), 'multi'),
    greatest(0, coalesce(p_active_seconds, 0)),
    v_deducted,
    v_provider_cost,
    v_idem
  )
  on conflict (idempotency_key) do nothing;

  insert into public.translation_usage_ledger(
    room_id, creator_user_id, payer_user_id,
    active_speech_seconds, distinct_translated_streams, billable_seconds, idempotency_key
  )
  values (
    p_room_id,
    p_payer_user_id,
    p_payer_user_id,
    greatest(0, coalesce(p_active_seconds, 0)),
    greatest(0, coalesce(p_streams, 0)),
    v_deducted,
    p_idempotency_key
  )
  on conflict do nothing;

  return query select (v_next > 0 and (v_daily_used + v_deducted) < coalesce(v_wallet.daily_limit_seconds, 36000)), v_next, v_deducted, false;
end $$;

revoke all on function public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text, text, uuid, text, text) to service_role;

-- 6. Server-side cleanup RPC for Vercel Cron (/api/cron/cleanup)
create or replace function public.cleanup_expired_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_released_res integer := 0;
  v_swept_rooms integer := 0;
  v_swept_sessions integer := 0;
  v_swept_windows integer := 0;
  v_swept_leases integer := 0;
begin
  v_released_res := public.release_expired_usage_reservations();

  delete from public.rooms where expires_at < now() - interval '24 hours';
  get diagnostics v_swept_rooms = row_count;

  delete from public.guest_sessions where expires_at <= now();
  get diagnostics v_swept_sessions = row_count;

  delete from public.request_windows where until_at < now();
  get diagnostics v_swept_windows = row_count;

  delete from public.media_leases where until_at < now();
  get diagnostics v_swept_leases = row_count;

  return jsonb_build_object(
    'releasedReservations', v_released_res,
    'sweptRooms', v_swept_rooms,
    'sweptSessions', v_swept_sessions,
    'sweptWindows', v_swept_windows,
    'sweptLeases', v_swept_leases
  );
end $$;

revoke all on function public.cleanup_expired_state() from public, anon, authenticated;
grant execute on function public.cleanup_expired_state() to service_role;

-- 7. Fast SQL Aggregate for Admin Dashboard & Global Provider Spend Caps
create or replace function public.get_provider_usage_summary()
returns table(
  total_billed_seconds bigint,
  total_provider_cost_usd numeric,
  daily_provider_cost_usd numeric,
  monthly_provider_cost_usd numeric
)
language sql
security definer
set search_path = ''
as $$
  select
    coalesce(sum(billed_seconds), 0)::bigint as total_billed_seconds,
    coalesce(round(sum(estimated_provider_cost_usd), 4), 0) as total_provider_cost_usd,
    coalesce(round(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 4), 0) as daily_provider_cost_usd,
    coalesce(round(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 4), 0) as monthly_provider_cost_usd
  from public.translation_usage;
$$;

revoke all on function public.get_provider_usage_summary() from public, anon, authenticated;
grant execute on function public.get_provider_usage_summary() to service_role;
