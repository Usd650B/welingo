-- Testing-mode translation records are auditable but never debit a wallet.
alter table public.translation_usage
  add column if not exists test_mode boolean not null default false;

create index if not exists translation_usage_test_mode_by_date
  on public.translation_usage(test_mode, created_at desc);

create or replace function public.record_tester_translation_usage(
  p_payer_user_id uuid,
  p_room_id uuid,
  p_speaker_user_id uuid,
  p_listener_user_id uuid,
  p_active_seconds integer,
  p_streams integer,
  p_idempotency_key text,
  p_source_language text default 'auto',
  p_target_language text default 'multi',
  p_model_used text default 'gpt-realtime-translate',
  p_provider_session_id text default null,
  p_provider_audio_seconds numeric default 0,
  p_audio_input_tokens integer default 0,
  p_audio_output_tokens integer default 0,
  p_text_input_tokens integer default 0,
  p_text_output_tokens integer default 0,
  p_estimated_provider_cost_usd numeric default 0,
  p_first_audio_latency_ms integer default null,
  p_total_latency_ms integer default null,
  p_reconnected boolean default false
)
returns table(recorded boolean, deduplicated boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet_id uuid;
  v_inserted integer := 0;
  v_provider_audio numeric(10, 2);
  v_provider_cost numeric(10, 5);
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'An idempotency key is required.';
  end if;
  if p_active_seconds is null or p_active_seconds < 0 or p_active_seconds > 300 then
    raise exception 'Active test usage must be between zero and 300 seconds per record.';
  end if;
  if p_streams is null or p_streams < 0 or p_streams > 100 then
    raise exception 'Translated stream count is outside the permitted range.';
  end if;

  if exists (
    select 1
    from public.translation_usage tu
    where tu.idempotency_key = p_idempotency_key
  ) then
    return query select false, true;
    return;
  end if;

  insert into public.wallets(owner_type, user_id, balance_seconds, reserved_seconds)
  select 'user', p.id, coalesce(p.wallet_seconds, 0), 0
  from public.profiles p
  where p.id = p_payer_user_id
  on conflict (user_id) do nothing;

  select w.id
  into v_wallet_id
  from public.wallets w
  where w.user_id = p_payer_user_id
    and w.owner_type = 'user';

  if v_wallet_id is null then
    raise exception 'Could not resolve the tester wallet for usage recording.';
  end if;

  v_provider_audio := round(greatest(0, coalesce(p_provider_audio_seconds, 0))::numeric, 2);
  v_provider_cost := round(greatest(0, coalesce(p_estimated_provider_cost_usd, 0))::numeric, 5);

  insert into public.translation_usage(
    conversation_id, wallet_id, speaker_user_id, listener_user_id,
    source_language, target_language, active_speech_seconds, billed_seconds,
    estimated_provider_cost_usd, idempotency_key, provider, model_used,
    provider_session_id, provider_audio_seconds, audio_input_tokens,
    audio_output_tokens, text_input_tokens, text_output_tokens,
    first_audio_latency_ms, total_latency_ms, reconnected, test_mode
  )
  values (
    p_room_id, v_wallet_id, p_speaker_user_id, p_listener_user_id,
    coalesce(nullif(p_source_language, ''), 'auto'),
    coalesce(nullif(p_target_language, ''), 'multi'),
    p_active_seconds, 0, v_provider_cost, p_idempotency_key, 'openai',
    coalesce(nullif(trim(p_model_used), ''), 'gpt-realtime-translate'),
    p_provider_session_id, v_provider_audio,
    greatest(0, coalesce(p_audio_input_tokens, 0)),
    greatest(0, coalesce(p_audio_output_tokens, 0)),
    greatest(0, coalesce(p_text_input_tokens, 0)),
    greatest(0, coalesce(p_text_output_tokens, 0)),
    p_first_audio_latency_ms, p_total_latency_ms,
    coalesce(p_reconnected, false), true
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    insert into public.translation_usage_ledger(
      room_id, creator_user_id, payer_user_id,
      active_speech_seconds, distinct_translated_streams,
      billable_seconds, idempotency_key
    )
    values (
      p_room_id, p_payer_user_id, p_payer_user_id,
      p_active_seconds, p_streams, 0, p_idempotency_key
    )
    on conflict do nothing;
  end if;
  return query select (v_inserted = 1), (v_inserted = 0);
end;
$$;

revoke all on function public.record_tester_translation_usage(
  uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, text,
  numeric, integer, integer, integer, integer, numeric, integer, integer, boolean
) from public, anon, authenticated;
grant execute on function public.record_tester_translation_usage(
  uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, text,
  numeric, integer, integer, integer, integer, numeric, integer, integer, boolean
) to service_role;
