-- ==============================================================================
-- WeLingo Production Hardening Migration (006)
-- Fixes PL/pgSQL output-parameter vs table-column ambiguity (`ERROR 42702`)
-- in `confirm_payment_and_credit_wallet`, `reserve_translation_seconds_v1`,
-- and `consume_translation_seconds_v2` using `#variable_conflict use_column`
-- and explicit table aliases.
-- ==============================================================================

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
#variable_conflict use_column
declare
  v_pay record;
  v_wallet_id uuid;
  v_seconds integer;
  v_next_balance integer;
  v_tx_type text;
begin
  select * into v_pay
  from public.payments p
  where p.id = p_payment_id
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

  select w.id into v_wallet_id
  from public.wallets w
  where w.user_id = v_pay.user_id
  for update;

  update public.wallets w
  set balance_seconds = w.balance_seconds + v_seconds,
      updated_at = now()
  where w.id = v_wallet_id
  returning w.balance_seconds into v_next_balance;

  update public.profiles pr
  set wallet_seconds = v_next_balance,
      plan_id = coalesce(v_pay.plan_id, pr.plan_id),
      updated_at = now()
  where pr.id = v_pay.user_id;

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

  update public.payments p
  set status = 'confirmed',
      provider_transaction_id = coalesce(p_provider_tx_id, p.provider_transaction_id),
      confirmed_at = now(),
      updated_at = now()
  where p.id = p_payment_id;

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
#variable_conflict use_column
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
  v_new_balance integer;
  v_new_reserved integer;
begin
  perform public.release_expired_usage_reservations();

  select
    s.emergency_translation_shutdown,
    s.global_daily_provider_spend_cap_usd,
    s.global_monthly_provider_spend_cap_usd
  into v_settings
  from public.application_settings s
  where s.id = 1;

  if coalesce(v_settings.emergency_translation_shutdown, false) then
    return query select false, 0, 0, 'Translation is temporarily paused by system administrators.'::text;
    return;
  end if;

  select
    coalesce(sum(tu.estimated_provider_cost_usd) filter (where tu.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce(sum(tu.estimated_provider_cost_usd) filter (where tu.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0)
  into v_daily_cost, v_monthly_cost
  from public.translation_usage tu;

  if v_daily_cost >= coalesce(v_settings.global_daily_provider_spend_cap_usd, 250)
     or v_monthly_cost >= coalesce(v_settings.global_monthly_provider_spend_cap_usd, 5000) then
    return query select false, 0, 0, 'Translation temporarily unavailable due to system spend protection.'::text;
    return;
  end if;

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
    select * into v_wallet from public.wallets w where w.id = v_org_wallet_id for update;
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
    from public.wallets w
    where w.user_id = p_payer_user_id and w.owner_type = 'user'
    for update;
  end if;

  if not found then
    return query select false, 0, 0, 'Wallet not found.'::text;
    return;
  end if;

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

  update public.wallets w
  set reserved_seconds = least(w.balance_seconds, w.reserved_seconds + v_reserve),
      updated_at = now()
  where w.id = v_wallet.id
  returning w.balance_seconds, w.reserved_seconds into v_new_balance, v_new_reserved;

  return query select
    true,
    v_reserve,
    greatest(0, v_new_balance - v_new_reserved),
    null::text;
end $$;

revoke all on function public.reserve_translation_seconds_v1(uuid, uuid, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_translation_seconds_v1(uuid, uuid, text, uuid, integer) to service_role;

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
#variable_conflict use_column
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
  select coalesce(s.emergency_translation_shutdown, false)
  into v_shutdown
  from public.application_settings s
  where s.id = 1;

  if v_shutdown then
    return query select false, 0, 0, false;
    return;
  end if;

  if p_idempotency_key is not null and (
    exists (select 1 from public.translation_usage tu where tu.idempotency_key = p_idempotency_key)
    or exists (select 1 from public.translation_usage_ledger tul where tul.idempotency_key = p_idempotency_key)
  ) then
    select coalesce(w.balance_seconds, p.wallet_seconds, 0)
    into v_next
    from public.profiles p
    left join public.wallets w on w.user_id = p.id and w.owner_type = 'user'
    where p.id = p_payer_user_id;
    return query select (coalesce(v_next, 0) > 0), coalesce(v_next, 0), 0, true;
    return;
  end if;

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
    select * into v_wallet from public.wallets w where w.id = v_org_wallet_id for update;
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
    from public.wallets w
    where w.user_id = p_payer_user_id and w.owner_type = 'user'
    for update;
  end if;

  if not found then
    return query select false, 0, 0, false;
    return;
  end if;

  if p_turn_id is not null then
    for v_res_row in
      select ur.id, ur.reserved_seconds
      from public.usage_reservations ur
      where ur.wallet_id = v_wallet.id
        and ur.turn_id = p_turn_id
        and ur.status = 'reserved'
        and (p_listener_user_id is null or ur.listener_user_id = p_listener_user_id)
      for update
    loop
      update public.usage_reservations ur
      set status = 'finalized', finalized_at = now()
      where ur.id = v_res_row.id;

      v_wallet.reserved_seconds := greatest(0, v_wallet.reserved_seconds - v_res_row.reserved_seconds);
    end loop;

    update public.wallets w
    set reserved_seconds = v_wallet.reserved_seconds,
        updated_at = now()
    where w.id = v_wallet.id;
  end if;

  if v_billable = 0 then
    return query select (v_wallet.balance_seconds > 0), v_wallet.balance_seconds, 0, false;
    return;
  end if;

  if v_wallet.balance_seconds <= 0 then
    return query select false, 0, 0, false;
    return;
  end if;

  select coalesce(sum(tu.billed_seconds), 0)
  into v_daily_used
  from public.translation_usage tu
  where tu.wallet_id = v_wallet.id
    and tu.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';

  v_daily_remaining := greatest(0, coalesce(v_wallet.daily_limit_seconds, 36000) - v_daily_used);
  if v_daily_remaining <= 0 then
    return query select false, v_wallet.balance_seconds, 0, false;
    return;
  end if;

  v_deducted := least(v_wallet.balance_seconds, v_billable, v_daily_remaining);
  v_next := greatest(0, v_wallet.balance_seconds - v_deducted);
  v_provider_cost := round((v_deducted * 0.000533)::numeric, 5);

  update public.wallets w
  set balance_seconds = v_next,
      reserved_seconds = least(w.reserved_seconds, v_next),
      updated_at = now()
  where w.id = v_wallet.id;

  if v_wallet.owner_type = 'user' then
    update public.profiles pr
    set wallet_seconds = v_next,
        updated_at = now()
    where pr.id = p_payer_user_id;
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
