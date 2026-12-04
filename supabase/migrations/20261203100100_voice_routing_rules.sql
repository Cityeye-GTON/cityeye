-- П6 «Маршрутизация»: rules «topic + district → service» (AI intake and routing, task 5).
--
-- A new systemic problem goes to the service of the rule for its topic and
-- district; without a rule, to the topic's service, as before. The deadline is
-- the chosen service's deadline_days, counted from the problem's creation.
-- Rules act on new problems only: open problems keep their service and due_at.
-- The «Настройки» screen of Abai changes the rules (akimat only, like other
-- settings: direction_assert_can_configure); every change goes to the log.

-- A rule's topic, district and service all belong to the rule's direction:
-- the composite keys below make the table refuse anything else.
alter table public.voice_topics add constraint voice_topics_id_direction_key unique (id, direction_id);
alter table public.voice_districts add constraint voice_districts_id_direction_key unique (id, direction_id);
alter table public.voice_services add constraint voice_services_id_direction_key unique (id, direction_id);

create table public.voice_routing_rules (
  direction_id uuid not null references public.directions(id) on delete cascade,
  topic_id uuid not null,
  district_id uuid not null,
  service_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (direction_id, topic_id, district_id),
  foreign key (topic_id, direction_id) references public.voice_topics(id, direction_id) on delete cascade,
  foreign key (district_id, direction_id) references public.voice_districts(id, direction_id) on delete cascade,
  foreign key (service_id, direction_id) references public.voice_services(id, direction_id) on delete cascade
);

-- Only the server reads and writes the rules.
alter table public.voice_routing_rules enable row level security;
revoke all on table public.voice_routing_rules from public, anon, authenticated;
grant select, insert, update, delete on table public.voice_routing_rules to service_role;

-- The service a new problem of this topic in this district goes to: the rule,
-- else the topic's service. No district (not found) → the topic's service.
create or replace function public.voice_service_for(p_direction_id uuid, p_topic_id uuid, p_district_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select r.service_id from public.voice_routing_rules r
     where r.direction_id = p_direction_id and r.topic_id = p_topic_id and r.district_id = p_district_id),
    (select t.service_id from public.voice_topics t
     where t.id = p_topic_id and t.direction_id = p_direction_id)
  );
$$;

-- Set (p_service_id) or remove (null) the rule for a topic and a district.
-- Returns {topic_id, district_id, service_id, changed}; no change → no log.
create or replace function public.voice_routing_set_rule(
  p_direction_slug text,
  p_topic_id uuid,
  p_district_id uuid,
  p_service_id uuid,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_topic public.voice_topics%rowtype;
  v_district public.voice_districts%rowtype;
  v_old uuid;
  v_topic_service text;
  v_from text;
  v_to text;
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and module = 'district_voice' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  select * into v_topic from public.voice_topics
  where id = p_topic_id and direction_id = v_direction.id;
  if not found then
    raise exception 'Тема не найдена' using errcode = 'P0001';
  end if;
  select * into v_district from public.voice_districts
  where id = p_district_id and direction_id = v_direction.id;
  if not found then
    raise exception 'Район не найден' using errcode = 'P0001';
  end if;
  if p_service_id is not null and not exists (
    select 1 from public.voice_services where id = p_service_id and direction_id = v_direction.id
  ) then
    raise exception 'Служба не найдена' using errcode = 'P0001';
  end if;

  -- One change at a time per cell, so the log's «from» is always right.
  perform pg_advisory_xact_lock(hashtext('voice_routing:' || p_topic_id::text || ':' || p_district_id::text));

  select service_id into v_old from public.voice_routing_rules
  where direction_id = v_direction.id and topic_id = p_topic_id and district_id = p_district_id;

  if v_old is not distinct from p_service_id then
    return jsonb_build_object('topic_id', p_topic_id, 'district_id', p_district_id,
      'service_id', p_service_id, 'changed', false);
  end if;

  if p_service_id is null then
    delete from public.voice_routing_rules
    where direction_id = v_direction.id and topic_id = p_topic_id and district_id = p_district_id;
  else
    insert into public.voice_routing_rules (direction_id, topic_id, district_id, service_id, updated_at)
    values (v_direction.id, p_topic_id, p_district_id, p_service_id, now())
    on conflict (direction_id, topic_id, district_id)
    do update set service_id = excluded.service_id, updated_at = excluded.updated_at;
  end if;

  select name into v_topic_service from public.voice_services where id = v_topic.service_id;
  v_from := coalesce((select name from public.voice_services where id = v_old),
    format('служба темы (%s)', coalesce(v_topic_service, 'не задана')));
  v_to := coalesce((select name from public.voice_services where id = p_service_id),
    format('служба темы (%s)', coalesce(v_topic_service, 'не задана')));

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'routing_rule_changed',
    format('Кому передавать: тема «%s», %s: %s → %s. Действует для новых проблем',
      v_topic.name, v_district.name, v_from, v_to),
    jsonb_build_object('role', p_actor_role, 'topic_id', p_topic_id, 'district_id', p_district_id,
      'from_service_id', v_old, 'to_service_id', p_service_id)
  );

  return jsonb_build_object('topic_id', p_topic_id, 'district_id', p_district_id,
    'service_id', p_service_id, 'changed', true);
end;
$$;

-- voice_attach_appeal as in 20261203100050_voice_topic_review_fixes.sql; only
-- the new problem's service (and so its deadline) now comes from voice_service_for.
create or replace function public.voice_attach_appeal(p_appeal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appeal public.voice_appeals%rowtype;
  v_direction public.directions%rowtype;
  v_topic public.voice_topics%rowtype;
  v_service public.voice_services%rowtype;
  v_service_id uuid;
  v_is_demo boolean;
  v_at timestamptz;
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
  select * into v_appeal from public.voice_appeals where id = p_appeal_id for update;
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;
  if v_appeal.topic_status <> 'confirmed' or v_appeal.problem_id is not null then
    return jsonb_build_object('problem_id', v_appeal.problem_id, 'problem_created', false);
  end if;

  select * into v_direction from public.directions where id = v_appeal.direction_id;
  select * into v_topic from public.voice_topics where id = v_appeal.topic_id;
  v_is_demo := v_appeal.is_demo;
  v_at := greatest(v_appeal.created_at, coalesce(v_appeal.topic_confirmed_at, v_appeal.created_at));
  v_district_id := v_appeal.district_id;

  if v_appeal.lat is not null then
    v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
    v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
    v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

    perform pg_advisory_xact_lock(hashtext('voice_rule:' || v_appeal.topic_id::text));

    select * into v_problem
    from public.voice_problems p
    where p.topic_id = v_appeal.topic_id
      and p.status = 'open'
      and p.is_demo = v_is_demo
      and public.voice_distance_m(v_appeal.lat, v_appeal.lng, p.center_lat, p.center_lng) <= v_radius
    order by public.voice_distance_m(v_appeal.lat, v_appeal.lng, p.center_lat, p.center_lng)
    limit 1;

    if found then
      update public.voice_appeals set problem_id = v_problem.id where id = p_appeal_id;
      update public.voice_problems set appeal_count = appeal_count + 1 where id = v_problem.id;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_direction.id, 'appeal_joins_problem',
        format('Новое обращение добавлено к системной проблеме «%s»', v_topic.name),
        'voice_problem', v_problem.id, jsonb_build_object('appeal_id', p_appeal_id)
      );
    else
      select count(*), avg(a.lat), avg(a.lng)
      into v_count, v_center_lat, v_center_lng
      from public.voice_appeals a
      where a.topic_id = v_appeal.topic_id
        and a.problem_id is null
        and a.topic_status = 'confirmed'
        and a.is_demo = v_is_demo
        and a.lat is not null
        and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
        and public.voice_distance_m(v_appeal.lat, v_appeal.lng, a.lat, a.lng) <= v_radius;

      if v_count >= v_min then
        -- Rule for (topic, district), else the topic's service; its deadline.
        v_service_id := public.voice_service_for(v_direction.id, v_appeal.topic_id, v_district_id);
        select * into v_service from public.voice_services where id = v_service_id;

        insert into public.voice_problems (
          direction_id, topic_id, service_id, district_id, center_lat, center_lng,
          appeal_count, is_demo, due_at
        )
        values (
          v_direction.id, v_appeal.topic_id, v_service_id, v_district_id,
          v_center_lat, v_center_lng, v_count, v_is_demo,
          now() + make_interval(days => v_service.deadline_days)
        )
        returning * into v_problem;

        update public.voice_appeals a
        set problem_id = v_problem.id
        where a.topic_id = v_appeal.topic_id
          and a.problem_id is null
          and a.topic_status = 'confirmed'
          and a.is_demo = v_is_demo
          and a.lat is not null
          and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
          and public.voice_distance_m(v_appeal.lat, v_appeal.lng, a.lat, a.lng) <= v_radius;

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
    'problem_id', v_problem.id,
    'problem_created', v_created
  );
end;
$$;

revoke all on function public.voice_service_for(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.voice_routing_set_rule(text, uuid, uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_attach_appeal(uuid) from public, anon, authenticated;
grant execute on function public.voice_service_for(uuid, uuid, uuid) to service_role;
grant execute on function public.voice_routing_set_rule(text, uuid, uuid, uuid, text, boolean) to service_role;
grant execute on function public.voice_attach_appeal(uuid) to service_role;
