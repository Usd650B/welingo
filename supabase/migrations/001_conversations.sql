-- WeLingo Supabase PostgreSQL Schema & Row Level Security
-- Apply once via Supabase CLI (`supabase db push`) or the Supabase SQL editor.
-- Authoritative floor-control mutations use optimistic concurrency control
-- (`UPDATE public.rooms ... WHERE id = $1 AND revision = $2`) under row locking.

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.guest_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  access_token text not null,
  refresh_token text not null,
  token_expiry bigint not null,
  session_hash text unique not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rooms (
  id uuid primary key,
  revision bigint not null default 0,
  document jsonb not null,
  token_hash text unique,
  code_hash text unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jsonb_typeof(document) = 'object' and document->>'id' = id::text)
);

create index if not exists room_expiration on public.rooms(expires_at);
create index if not exists session_expiration on public.guest_sessions(expires_at);

create table if not exists public.room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  status text not null,
  speaker_state text not null default 'LISTENING',
  speaking_language text not null default 'en',
  listening_language text not null default 'en',
  is_host boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_id, user_id)
);

create index if not exists memberships_by_user on public.room_members(user_id, room_id);
create index if not exists memberships_by_room on public.room_members(room_id, status);

create table if not exists public.room_invitations (
  id uuid primary key default gen_random_uuid(),
  room_id uuid unique not null references public.rooms on delete cascade,
  token_hash text unique,
  code_hash text unique,
  revoked_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.speaker_queue (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  position integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_id, user_id),
  unique (room_id, position)
);

create table if not exists public.speaker_turns (
  id uuid primary key,
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists turns_by_room on public.speaker_turns(room_id);

create table if not exists public.room_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  revision bigint not null,
  event_type text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_id, revision)
);

create table if not exists public.language_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users on delete cascade,
  speaking text not null,
  listening text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.voice_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users on delete cascade,
  voice text not null,
  speed real not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.usage_metrics (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  metric text not null,
  value double precision not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists usage_metrics_by_room on public.usage_metrics(room_id, metric);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  message text not null check (length(message) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security on every table and lock down direct client writes.
-- All room mutations flow through server-authoritative API routes using service_role,
-- preventing participants from assigning themselves host permissions or reading private rooms.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles',
    'guest_sessions',
    'rooms',
    'room_members',
    'room_invitations',
    'speaker_queue',
    'speaker_turns',
    'room_events',
    'language_preferences',
    'voice_preferences',
    'usage_metrics',
    'feedback'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Authenticated anonymous guests may ONLY read their own membership rows and
-- room_events for rooms where they hold an active joined membership.
grant select on public.room_members, public.room_events to authenticated;

drop policy if exists own_memberships on public.room_members;
create policy own_memberships
  on public.room_members
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists active_room_events on public.room_events;
create policy active_room_events
  on public.room_events
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.room_members m
      where m.room_id = room_events.room_id
        and m.user_id = (select auth.uid())
        and m.status = 'joined'
    )
  );

-- Publish room_events and room_members for real-time room sync (including waiting-room approval)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_events'
  ) then
    alter publication supabase_realtime add table public.room_events;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_members'
  ) then
    alter publication supabase_realtime add table public.room_members;
  end if;
end $$;

create or replace function public.reflect_room()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  m jsonb;
  old_member jsonb;
  pos integer := 0;
  who text;
  changed boolean;
  prior jsonb;
begin
  if tg_op = 'UPDATE' then
    prior := old.document;
  else
    prior := '{}'::jsonb;
  end if;

  changed := (prior - 'members' - 'revision') is distinct from (new.document - 'members' - 'revision');

  for m in select value from jsonb_array_elements(new.document->'members') loop
    select value into old_member
    from jsonb_array_elements(coalesce(prior->'members', '[]'::jsonb))
    where value->>'id' = m->>'id';

    if (old_member - 'seen') is distinct from (m - 'seen')
       or prior->>'host' is distinct from new.document->>'host' then
      changed := true;

      insert into public.profiles(id, display_name)
      values ((m->>'id')::uuid, m->>'name')
      on conflict (id) do update
        set display_name = excluded.display_name,
            updated_at = now();

      insert into public.room_members(
        room_id, user_id, status, speaker_state, speaking_language, listening_language, is_host
      )
      values (
        new.id,
        (m->>'id')::uuid,
        m->>'status',
        coalesce(m->>'speakerState', 'LISTENING'),
        coalesce(m->>'speaking', 'en'),
        coalesce(m->>'listening', 'en'),
        m->>'id' = new.document->>'host'
      )
      on conflict (room_id, user_id) do update
        set status = excluded.status,
            speaker_state = excluded.speaker_state,
            speaking_language = excluded.speaking_language,
            listening_language = excluded.listening_language,
            is_host = excluded.is_host,
            updated_at = now();

      insert into public.language_preferences(user_id, speaking, listening)
      values ((m->>'id')::uuid, m->>'speaking', m->>'listening')
      on conflict (user_id) do update
        set speaking = excluded.speaking,
            listening = excluded.listening,
            updated_at = now();

      insert into public.voice_preferences(user_id, voice, speed)
      values ((m->>'id')::uuid, m->>'voice', (m->>'speed')::real)
      on conflict (user_id) do update
        set voice = excluded.voice,
            speed = excluded.speed,
            updated_at = now();
    end if;
  end loop;

  if prior->'queue' is distinct from new.document->'queue' then
    delete from public.speaker_queue where room_id = new.id;
    for who in select value from jsonb_array_elements_text(new.document->'queue') loop
      pos := pos + 1;
      insert into public.speaker_queue(room_id, user_id, position)
      values (new.id, who::uuid, pos);
    end loop;
  end if;

  if prior->>'turnId' is distinct from new.document->>'turnId' then
    if prior->>'turnId' is not null then
      update public.speaker_turns
      set ended_at = now(), updated_at = now()
      where id = (prior->>'turnId')::uuid;
    end if;
    if new.document->>'turnId' is not null then
      insert into public.speaker_turns(id, room_id, user_id)
      values ((new.document->>'turnId')::uuid, new.id, (new.document->>'active')::uuid)
      on conflict (id) do nothing;
    end if;
  end if;

  if tg_op = 'INSERT'
     or old.token_hash is distinct from new.token_hash
     or old.code_hash is distinct from new.code_hash then
    insert into public.room_invitations(room_id, token_hash, code_hash, revoked_at, expires_at)
    values (
      new.id,
      new.token_hash,
      new.code_hash,
      case when new.token_hash is null then now() else null end,
      new.expires_at
    )
    on conflict (room_id) do update
      set token_hash = excluded.token_hash,
          code_hash = excluded.code_hash,
          revoked_at = excluded.revoked_at,
          updated_at = now();
  end if;

  if changed then
    insert into public.room_events(room_id, revision, event_type)
    values (new.id, new.revision, new.document->>'state')
    on conflict (room_id, revision) do nothing;
  end if;

  return new;
end $$;

drop trigger if exists reflect_room on public.rooms;
create trigger reflect_room
  after insert or update on public.rooms
  for each row execute function public.reflect_room();

create or replace function public.touch_room()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists touch_room on public.rooms;
create trigger touch_room
  before update on public.rooms
  for each row execute function public.touch_room();

-- Distributed rate-limiting counters shared across all Vercel function instances
create table if not exists public.request_windows (
  key text primary key,
  count integer not null,
  until_at timestamptz not null
);

alter table public.request_windows enable row level security;
revoke all on public.request_windows from public, anon, authenticated;
grant select, insert, update, delete on public.request_windows to service_role;

create or replace function public.room_quota(counter_key text, ceiling integer)
returns boolean
language sql
set search_path = ''
as $$
  insert into public.request_windows as w(key, count, until_at)
  values (counter_key, 1, now() + interval '1 minute')
  on conflict (key) do update
    set count = case when w.until_at <= now() then 1 else w.count + 1 end,
        until_at = case when w.until_at <= now() then now() + interval '1 minute' else w.until_at end
  returning count <= ceiling;
$$;

revoke all on function public.room_quota(text, integer) from public, anon, authenticated;
grant execute on function public.room_quota(text, integer) to service_role;

-- Distributed lease serializing writes to external LiveKit participant permissions
create table if not exists public.media_leases (
  room_id uuid primary key references public.rooms on delete cascade,
  owner uuid not null,
  until_at timestamptz not null
);

alter table public.media_leases enable row level security;
revoke all on public.media_leases from public, anon, authenticated;
grant select, insert, update, delete on public.media_leases to service_role;

create or replace function public.room_media_lease(target uuid, ticket uuid)
returns boolean
language sql
set search_path = ''
as $$
  with claimed as (
    insert into public.media_leases as l(room_id, owner, until_at)
    values (target, ticket, now() + interval '60 seconds')
    on conflict (room_id) do update
      set owner = excluded.owner,
          until_at = excluded.until_at
      where l.until_at <= now()
    returning 1
  )
  select exists(select 1 from claimed);
$$;

revoke all on function public.room_media_lease(uuid, uuid) from public, anon, authenticated;
grant execute on function public.room_media_lease(uuid, uuid) to service_role;

-- Retention cleanup via pg_cron (enabled automatically when pg_cron extension is available)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule(
      'welingo-expire',
      '17 * * * *',
      $job$
        delete from public.rooms where expires_at < now() - interval '24 hours';
        delete from public.guest_sessions where expires_at <= now();
        delete from auth.users u
        where u.is_anonymous
          and u.created_at < now() - interval '2 days'
          and exists (select 1 from public.profiles p where p.id = u.id)
          and not exists (select 1 from public.room_members m where m.user_id = u.id)
          and not exists (select 1 from public.guest_sessions s where s.user_id = u.id);
      $job$
    );
    perform cron.schedule(
      'welingo-counters',
      '27 * * * *',
      $job$delete from public.request_windows where until_at < now()$job$
    );
  end if;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'pg_cron scheduling skipped; enable pg_cron in Supabase Database Extensions for automated retention cleanup.';
end $$;
