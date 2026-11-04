-- "Голос района": appeals, directories of topics, services and districts, and
-- the rule that turns repeated appeals into a systemic problem.
--
-- Appeals can hold free text and exact addresses, so these tables are for the
-- server only. Public screens get aggregates built by the server.

create table if not exists public.voice_services (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  name text not null,
  deadline_days integer not null default 14 check (deadline_days > 0),
  unique (direction_id, name)
);

create table if not exists public.voice_topics (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  service_id uuid not null references public.voice_services (id),
  name text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  unique (direction_id, name)
);

create table if not exists public.voice_districts (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  name text not null,
  aliases text[] not null default '{}',
  center_lat double precision not null,
  center_lng double precision not null,
  sort_order integer not null default 0,
  unique (direction_id, name)
);

create table if not exists public.voice_problems (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  topic_id uuid not null references public.voice_topics (id),
  service_id uuid not null references public.voice_services (id),
  district_id uuid references public.voice_districts (id),
  center_lat double precision not null,
  center_lng double precision not null,
  appeal_count integer not null default 0,
  is_demo boolean not null default false,
  status text not null default 'open' check (status in ('open', 'resolved')),
  due_at timestamptz not null,
  escalated_at timestamptz,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now()
);

create index if not exists voice_problems_open_idx
  on public.voice_problems (direction_id, topic_id)
  where status = 'open';

create table if not exists public.voice_appeals (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  topic_id uuid not null references public.voice_topics (id),
  district_id uuid references public.voice_districts (id),
  problem_id uuid references public.voice_problems (id) on delete set null,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  address text,
  body text,
  source text not null check (source in ('manual', 'voice', 'csv', 'telegram')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists voice_appeals_cluster_idx
  on public.voice_appeals (direction_id, topic_id, created_at desc);

alter table public.voice_services enable row level security;
alter table public.voice_topics enable row level security;
alter table public.voice_districts enable row level security;
alter table public.voice_problems enable row level security;
alter table public.voice_appeals enable row level security;

revoke all on public.voice_services, public.voice_topics, public.voice_districts,
  public.voice_problems, public.voice_appeals from anon, authenticated;
grant all on public.voice_services, public.voice_topics, public.voice_districts,
  public.voice_problems, public.voice_appeals to service_role;

-- The bot's conversation for this direction.
alter table public.telegram_sessions
  add column if not exists voice_slug text,
  add column if not exists voice_step text check (voice_step in ('topic', 'place', 'details')),
  add column if not exists voice_topic_id uuid references public.voice_topics (id) on delete set null,
  add column if not exists voice_lat double precision,
  add column if not exists voice_lng double precision,
  add column if not exists voice_address text;

update public.directions
set settings = settings || '{"demo_enabled": true}'::jsonb
where slug = 'voice-abai';

-- Directories. Deadlines and district centers are starting values to review.
with d as (select id from public.directions where slug = 'voice-abai')
insert into public.voice_services (direction_id, name, deadline_days)
select d.id, s.name, s.days
from d, (values
  ('Отдел ЖКХ', 14),
  ('Отдел дорог и строительства', 30),
  ('Отдел транспорта', 14),
  ('Аппарат акима', 14)
) as s(name, days)
on conflict (direction_id, name) do nothing;

with d as (select id from public.directions where slug = 'voice-abai')
insert into public.voice_topics (direction_id, service_id, name, sort_order)
select d.id, svc.id, t.name, t.ord
from d
cross join (values
  ('Дороги и тротуары', 'Отдел дорог и строительства', 10),
  ('Уличное освещение', 'Отдел ЖКХ', 20),
  ('Вода и канализация', 'Отдел ЖКХ', 30),
  ('Отопление', 'Отдел ЖКХ', 40),
  ('Мусор и благоустройство', 'Отдел ЖКХ', 50),
  ('Общественный транспорт', 'Отдел транспорта', 60),
  ('Другое', 'Аппарат акима', 70)
) as t(name, service, ord)
join public.voice_services svc on svc.direction_id = d.id and svc.name = t.service
on conflict (direction_id, name) do nothing;

with d as (select id from public.directions where slug = 'voice-abai')
insert into public.voice_districts (direction_id, name, aliases, center_lat, center_lng, sort_order)
select d.id, x.name, x.aliases, x.lat, x.lng, x.ord
from d, (values
  ('город Семей', array['семей', 'семипалатинск'], 50.411, 80.228, 10),
  ('город Курчатов', array['курчатов'], 50.756, 78.542, 20),
  ('Абайский район', array['абайский', 'караул', 'қарауыл'], 48.946, 79.252, 30),
  ('Аксуатский район', array['аксуат', 'ақсуат'], 47.760, 82.790, 40),
  ('Аягозский район', array['аягоз', 'аягөз'], 47.964, 80.436, 50),
  ('Бескарагайский район', array['бескарагай', 'бесқарағай'], 50.890, 79.500, 60),
  ('Бородулихинский район', array['бородулиха'], 50.717, 80.933, 70),
  ('Жарминский район', array['жарма', 'калбатау', 'қалбатау'], 49.330, 81.570, 80),
  ('Кокпектинский район', array['кокпекты', 'көкпекті'], 48.760, 82.370, 90),
  ('Урджарский район', array['урджар', 'үржар'], 47.090, 81.630, 100)
) as x(name, aliases, lat, lng, ord)
on conflict (direction_id, name) do nothing;

create or replace function public.voice_distance_m(
  p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = public
as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

-- District from the directory: the nearest center for a point, otherwise a name
-- found in the address.
create or replace function public.voice_find_district(
  p_direction_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_address text
)
returns uuid
language sql
stable
set search_path = public
as $$
  select id from (
    select d.id,
           public.voice_distance_m(p_lat, p_lng, d.center_lat, d.center_lng) as rank
    from public.voice_districts d
    where d.direction_id = p_direction_id and p_lat is not null and p_lng is not null
    union all
    select d.id, 1e12
    from public.voice_districts d
    where d.direction_id = p_direction_id
      and (p_lat is null or p_lng is null)
      and exists (select 1 from unnest(d.aliases) a where lower(p_address) like '%' || a || '%')
  ) candidates
  order by rank
  limit 1;
$$;

-- Add one appeal and apply the systemic rule: N or more appeals on one topic
-- within X meters over Y days. Only the server calls this, after checking the
-- actor. It also removes personal data from the text before calling.
create or replace function public.voice_submit_appeal(
  p_direction_slug text,
  p_topic_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_address text,
  p_body text,
  p_source text,
  p_actor_role text,
  p_via_demo boolean,
  p_created_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_topic public.voice_topics%rowtype;
  v_service public.voice_services%rowtype;
  v_is_demo boolean := p_via_demo;
  v_at timestamptz := coalesce(p_created_at, now());
  v_appeal_id uuid;
  v_district_id uuid;
  v_problem public.voice_problems%rowtype;
  v_min integer;
  v_radius numeric;
  v_days numeric;
  v_center_lat double precision;
  v_center_lng double precision;
  v_count integer;
  v_created boolean := false;
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and module = 'district_voice' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;

  if p_via_demo and not coalesce((v_direction.settings ->> 'demo_enabled')::boolean, false) then
    raise exception 'Демо-режим выключен' using errcode = '42501';
  end if;
  if p_actor_role not in ('operator', 'service', 'akimat')
     and not (p_actor_role = 'resident' and p_source = 'telegram') then
    raise exception 'Вносить обращения может оператор или служба' using errcode = '42501';
  end if;

  select * into v_topic from public.voice_topics
  where id = p_topic_id and direction_id = v_direction.id and is_active;
  if not found then
    raise exception 'Тема не найдена' using errcode = 'P0001';
  end if;
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'Нужны обе координаты' using errcode = 'P0001';
  end if;
  if p_lat is null and nullif(btrim(p_address), '') is null then
    raise exception 'Укажите адрес или точку на карте' using errcode = 'P0001';
  end if;

  v_district_id := public.voice_find_district(v_direction.id, p_lat, p_lng, p_address);

  insert into public.voice_appeals (
    direction_id, topic_id, district_id, lat, lng, address, body, source, is_demo, created_at
  )
  values (
    v_direction.id, p_topic_id, v_district_id, p_lat, p_lng,
    nullif(btrim(p_address), ''), nullif(btrim(p_body), ''), p_source, v_is_demo, v_at
  )
  returning id into v_appeal_id;

  -- Without a point the systemic rule can't apply; the appeal still counts by
  -- topic and district.
  if p_lat is not null then
    v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
    v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
    v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

    -- Serialize per topic so two appeals can't create two problems.
    perform pg_advisory_xact_lock(hashtext('voice_rule:' || p_topic_id::text));

    select * into v_problem
    from public.voice_problems p
    where p.topic_id = p_topic_id
      and p.status = 'open'
      and p.is_demo = v_is_demo
      and public.voice_distance_m(p_lat, p_lng, p.center_lat, p.center_lng) <= v_radius
    order by public.voice_distance_m(p_lat, p_lng, p.center_lat, p.center_lng)
    limit 1;

    if found then
      update public.voice_appeals set problem_id = v_problem.id where id = v_appeal_id;
      update public.voice_problems set appeal_count = appeal_count + 1 where id = v_problem.id;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_direction.id, 'appeal_joins_problem',
        format('Новое обращение добавлено к системной проблеме «%s»', v_topic.name),
        'voice_problem', v_problem.id, jsonb_build_object('appeal_id', v_appeal_id)
      );
    else
      select count(*), avg(a.lat), avg(a.lng)
      into v_count, v_center_lat, v_center_lng
      from public.voice_appeals a
      where a.topic_id = p_topic_id
        and a.problem_id is null
        and a.is_demo = v_is_demo
        and a.lat is not null
        and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
        and public.voice_distance_m(p_lat, p_lng, a.lat, a.lng) <= v_radius;

      if v_count >= v_min then
        select * into v_service from public.voice_services where id = v_topic.service_id;

        insert into public.voice_problems (
          direction_id, topic_id, service_id, district_id, center_lat, center_lng,
          appeal_count, is_demo, due_at
        )
        values (
          v_direction.id, p_topic_id, v_topic.service_id, v_district_id,
          v_center_lat, v_center_lng, v_count, v_is_demo,
          now() + make_interval(days => v_service.deadline_days)
        )
        returning * into v_problem;

        update public.voice_appeals a
        set problem_id = v_problem.id
        where a.topic_id = p_topic_id
          and a.problem_id is null
          and a.is_demo = v_is_demo
          and a.lat is not null
          and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
          and public.voice_distance_m(p_lat, p_lng, a.lat, a.lng) <= v_radius;

        v_created := true;

        insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
        values (
          'voice.problem_created', 'government',
          format('Системная проблема: %s', v_topic.name),
          format('%s обращений по теме «%s». Ответственный: %s.', v_count, v_topic.name, v_service.name),
          jsonb_build_object('problem_id', v_problem.id, 'direction_id', v_direction.id)
        );

        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        values (
          v_direction.id, 'systemic_problem_created',
          format('Системная проблема «%s»: %s обращений. Ответственный: %s', v_topic.name, v_count, v_service.name),
          'voice_problem', v_problem.id,
          jsonb_build_object('min_reports', v_min, 'radius_m', v_radius, 'window_days', v_days, 'count', v_count, 'due_at', v_problem.due_at)
        );
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'appeal_id', v_appeal_id,
    'district', (select name from public.voice_districts where id = v_district_id),
    'problem_id', v_problem.id,
    'problem_created', v_created
  );
end;
$$;

-- Closing a systemic problem is a person's decision.
create or replace function public.voice_resolve_problem(
  p_problem_id uuid,
  p_note text,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_problem public.voice_problems%rowtype;
  v_topic text;
  v_demo_enabled boolean;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('service', 'akimat') then
    raise exception 'Закрыть проблему может служба или акимат' using errcode = '42501';
  end if;
  if p_via_demo then
    select coalesce((settings ->> 'demo_enabled')::boolean, false) into v_demo_enabled
    from public.directions where id = v_problem.direction_id;
    if not (v_problem.is_demo and v_demo_enabled) then
      raise exception 'Демо-роль работает только с демо-данными' using errcode = '42501';
    end if;
  end if;
  if v_problem.status <> 'open' then
    raise exception 'Проблема уже закрыта' using errcode = 'P0001';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'Опишите, что сделано' using errcode = 'P0001';
  end if;

  update public.voice_problems
  set status = 'resolved', resolved_at = now(), resolution_note = left(btrim(p_note), 1000)
  where id = p_problem_id;

  select name into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_resolved',
    format('Системная проблема «%s» закрыта', v_topic),
    'voice_problem', p_problem_id, jsonb_build_object('role', p_actor_role)
  );

  return jsonb_build_object('status', 'resolved');
end;
$$;

-- Time rule, run by pg_cron: an overdue problem goes to the akimat, once.
create or replace function public.voice_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_escalated integer := 0;
begin
  for v_row in
    select p.id, p.direction_id, p.due_at, t.name as topic, s.name as service, c.chat_id
    from public.voice_problems p
    join public.voice_topics t on t.id = p.topic_id
    join public.voice_services s on s.id = p.service_id
    left join public.telegram_escalation_chats c on c.direction_id = p.direction_id
    where p.status = 'open' and p.escalated_at is null and p.due_at < now()
    for update of p
  loop
    update public.voice_problems set escalated_at = now() where id = v_row.id;

    insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
    values (
      'voice.problem_escalated', 'government',
      format('Просрочена системная проблема: %s', v_row.topic),
      format('Срок истёк. Ответственный: %s.', v_row.service),
      jsonb_build_object('problem_id', v_row.id, 'direction_id', v_row.direction_id)
    );

    if v_row.chat_id is not null then
      insert into public.telegram_outbox (chat_id, body)
      values (v_row.chat_id, format('Просрочена системная проблема «%s». Ответственный: %s.', v_row.topic, v_row.service));
    end if;

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id, 'problem_overdue_escalates',
      format('Системная проблема «%s»: срок прошёл, эскалация в акимат', v_row.topic),
      'voice_problem', v_row.id, jsonb_build_object('due_at', v_row.due_at)
    );
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('escalated', v_escalated);
end;
$$;

revoke all on function public.voice_distance_m(double precision, double precision, double precision, double precision) from public, anon, authenticated;
revoke all on function public.voice_find_district(uuid, double precision, double precision, text) from public, anon, authenticated;
revoke all on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.voice_resolve_problem(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_run_rules() from public, anon, authenticated;
grant execute on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz) to service_role;
grant execute on function public.voice_resolve_problem(uuid, text, text, boolean) to service_role;

select cron.schedule('voice-rules', '*/5 * * * *', 'select public.voice_run_rules()');
