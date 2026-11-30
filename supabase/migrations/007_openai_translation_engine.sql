-- ==============================================================================
-- WeLingo OpenAI Real-Time Translation Engine Migration (007)
-- Additive, non-destructive migration adding:
--   1. Detailed OpenAI provider telemetry columns on `public.translation_usage`
--      (model_used, provider_session_id, provider_audio_seconds, audio/text
--      tokens, first-audio & total latency, reconnection tracking).
--   2. Admin Translation Engine settings on `public.application_settings`
--      (enabled_models, fallback_enabled, disabled_directions,
--      validated_fallback_languages, max_concurrent_sessions).
--   3. Upgraded `consume_translation_seconds_v2` recording real provider cost &
--      latency separately from customer billed translation seconds.
--   4. `get_translation_engine_metrics()` SQL RPC returning real operational
--      analytics (per model, per language direction, latency percentiles,
--      reconnection rate, failed translations, and top languages).
-- ==============================================================================

-- 1. Extend translation_usage with OpenAI provider telemetry
alter table public.translation_usage
  add column if not exists provider text not null default 'openai',
  add column if not exists model_used text not null default 'gpt-realtime-translate',
  add column if not exists provider_session_id text,
  add column if not exists provider_audio_seconds numeric(10, 2) not null default 0,
  add column if not exists audio_input_tokens integer not null default 0,
  add column if not exists audio_output_tokens integer not null default 0,
  add column if not exists text_input_tokens integer not null default 0,
  add column if not exists text_output_tokens integer not null default 0,
  add column if not exists first_audio_latency_ms integer,
  add column if not exists total_latency_ms integer,
  add column if not exists reconnected boolean not null default false;

create index if not exists translation_usage_by_model
  on public.translation_usage(model_used, created_at desc);

create index if not exists translation_usage_by_direction
  on public.translation_usage(source_language, target_language, created_at desc);

-- 2. Extend application_settings with Translation Engine controls
alter table public.application_settings
  add column if not exists enabled_models text[] not null default array['gpt-realtime-translate'],
  add column if not exists fallback_enabled boolean not null default false,
  add column if not exists disabled_directions text[] not null default array[]::text[],
  add column if not exists validated_fallback_languages text[] not null default array[]::text[],
  add column if not exists max_concurrent_sessions integer not null default 50;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'app_settings_max_concurrent_sessions_chk'
  ) then
    alter table public.application_settings
      add constraint app_settings_max_concurrent_sessions_chk
      check (max_concurrent_sessions between 1 and 5000);
  end if;
end $$;

-- Expand default enabled_languages on the singleton settings row to include all 13
-- officially supported gpt-realtime-translate output languages plus priority Swahili & Arabic
update public.application_settings
set enabled_languages = array[
  'en','es','pt','fr','de','it','ru','zh','ja','ko','hi','id','vi','sw','ar'
]
where id = 1
  and enabled_languages = array['sw','en','fr','ar','pt'];

-- 3. Upgrade consume_translation_seconds_v2 to persist real OpenAI telemetry & provider cost
drop function if exists public.consume_translation_seconds_v2(uuid, uuid, integer, integer, text, text, uuid, text, text);

create or replace function public.consume_translation_seconds_v2(
  p_payer_user_id uuid,
  p_room_id uuid,
  p_active_seconds integer,
  p_streams integer,
  p_idempotency_key text default null,
  p_turn_id text default null,
  p_listener_user_id uuid default null,
  p_source_language text default 'auto',
  p_target_language text default 'multi',
  p_model_used text default 'gpt-realtime-translate',
  p_provider_session_id text default null,
  p_provider_audio_seconds numeric default null,
  p_audio_input_tokens integer default 0,
  p_audio_output_tokens integer default 0,
  p_text_input_tokens integer default 0,
  p_text_output_tokens integer default 0,
  p_estimated_provider_cost_usd numeric default null,
  p_first_audio_latency_ms integer default null,
  p_total_latency_ms integer default null,
  p_reconnected boolean default false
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
  v_provider_audio numeric(10, 2);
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
  v_provider_audio := round(greatest(0, coalesce(p_provider_audio_seconds, v_deducted::numeric))::numeric, 2);
  -- Default OpenAI gpt-realtime-translate rate ($0.034/min) unless caller provides exact token/duration cost
  v_provider_cost := round(
    greatest(
      0,
      coalesce(p_estimated_provider_cost_usd, (v_provider_audio / 60.0) * 0.034)
    )::numeric,
    5
  );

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
    billed_seconds, estimated_provider_cost_usd, idempotency_key,
    provider, model_used, provider_session_id, provider_audio_seconds,
    audio_input_tokens, audio_output_tokens, text_input_tokens, text_output_tokens,
    first_audio_latency_ms, total_latency_ms, reconnected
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
    v_idem,
    'openai',
    coalesce(nullif(trim(p_model_used), ''), 'gpt-realtime-translate'),
    p_provider_session_id,
    v_provider_audio,
    greatest(0, coalesce(p_audio_input_tokens, 0)),
    greatest(0, coalesce(p_audio_output_tokens, 0)),
    greatest(0, coalesce(p_text_input_tokens, 0)),
    greatest(0, coalesce(p_text_output_tokens, 0)),
    p_first_audio_latency_ms,
    p_total_latency_ms,
    coalesce(p_reconnected, false)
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

revoke all on function public.consume_translation_seconds_v2(
  uuid, uuid, integer, integer, text, text, uuid, text, text, text, text, numeric, integer, integer, integer, integer, numeric, integer, integer, boolean
) from public, anon, authenticated;
grant execute on function public.consume_translation_seconds_v2(
  uuid, uuid, integer, integer, text, text, uuid, text, text, text, text, numeric, integer, integer, integer, integer, numeric, integer, integer, boolean
) to service_role;

-- 4. Operational Translation Engine Metrics RPC (real DB aggregates, zero invented data)
create or replace function public.get_translation_engine_metrics()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with totals as (
    select
      count(*)::bigint as total_sessions,
      coalesce(sum(billed_seconds), 0)::bigint as total_customer_seconds,
      coalesce(round(sum(provider_audio_seconds), 2), 0) as total_provider_audio_seconds,
      coalesce(round(sum(estimated_provider_cost_usd), 5), 0) as total_provider_cost_usd,
      coalesce(round(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 5), 0) as daily_provider_cost_usd,
      coalesce(round(sum(estimated_provider_cost_usd) filter (where created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 5), 0) as monthly_provider_cost_usd,
      round(avg(first_audio_latency_ms))::integer as avg_first_audio_latency_ms,
      round(percentile_cont(0.5) within group (order by first_audio_latency_ms))::integer as p50_first_audio_latency_ms,
      round(percentile_cont(0.95) within group (order by first_audio_latency_ms))::integer as p95_first_audio_latency_ms,
      case
        when count(*) = 0 then 0
        else round((count(*) filter (where reconnected = true)::numeric / count(*)::numeric) * 100, 2)
      end as reconnection_rate_pct
    from public.translation_usage
  ),
  by_model as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'model', m.model_used,
      'sessions', m.sessions,
      'customerSeconds', m.customer_seconds,
      'providerAudioSeconds', m.provider_audio_seconds,
      'estimatedCostUsd', m.cost_usd,
      'avgLatencyMs', m.avg_latency_ms
    ) order by m.cost_usd desc), '[]'::jsonb) as rows
    from (
      select
        model_used,
        count(*)::bigint as sessions,
        coalesce(sum(billed_seconds), 0)::bigint as customer_seconds,
        coalesce(round(sum(provider_audio_seconds), 2), 0) as provider_audio_seconds,
        coalesce(round(sum(estimated_provider_cost_usd), 5), 0) as cost_usd,
        round(avg(first_audio_latency_ms))::integer as avg_latency_ms
      from public.translation_usage
      group by model_used
    ) m
  ),
  by_direction as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'direction', d.source_language || '->' || d.target_language,
      'source', d.source_language,
      'target', d.target_language,
      'sessions', d.sessions,
      'customerSeconds', d.customer_seconds,
      'estimatedCostUsd', d.cost_usd,
      'avgLatencyMs', d.avg_latency_ms
    ) order by d.cost_usd desc), '[]'::jsonb) as rows
    from (
      select
        source_language,
        target_language,
        count(*)::bigint as sessions,
        coalesce(sum(billed_seconds), 0)::bigint as customer_seconds,
        coalesce(round(sum(estimated_provider_cost_usd), 5), 0) as cost_usd,
        round(avg(first_audio_latency_ms))::integer as avg_latency_ms
      from public.translation_usage
      group by source_language, target_language
      limit 30
    ) d
  ),
  top_langs as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'language', l.target_language,
      'sessions', l.sessions,
      'customerSeconds', l.customer_seconds
    ) order by l.customer_seconds desc), '[]'::jsonb) as rows
    from (
      select
        target_language,
        count(*)::bigint as sessions,
        coalesce(sum(billed_seconds), 0)::bigint as customer_seconds
      from public.translation_usage
      group by target_language
      limit 15
    ) l
  ),
  errors_count as (
    select count(*)::bigint as total_errors from public.translation_errors
  )
  select jsonb_build_object(
    'totalSessions', t.total_sessions,
    'totalCustomerSeconds', t.total_customer_seconds,
    'totalProviderAudioSeconds', t.total_provider_audio_seconds,
    'totalProviderCostUsd', t.total_provider_cost_usd,
    'dailyProviderCostUsd', t.daily_provider_cost_usd,
    'monthlyProviderCostUsd', t.monthly_provider_cost_usd,
    'avgFirstAudioLatencyMs', t.avg_first_audio_latency_ms,
    'p50FirstAudioLatencyMs', t.p50_first_audio_latency_ms,
    'p95FirstAudioLatencyMs', t.p95_first_audio_latency_ms,
    'reconnectionRatePct', t.reconnection_rate_pct,
    'failedTranslationsCount', e.total_errors,
    'byModel', bm.rows,
    'byDirection', bd.rows,
    'topLanguages', tl.rows
  )
  from totals t, by_model bm, by_direction bd, top_langs tl, errors_count e;
$$;

revoke all on function public.get_translation_engine_metrics() from public, anon, authenticated;
grant execute on function public.get_translation_engine_metrics() to service_role;
