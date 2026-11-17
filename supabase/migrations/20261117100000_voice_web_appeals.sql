-- Residents of «Голос района» send appeals from the site, not only from the bot.
-- The site's server calls voice_submit_appeal with the service key, as the bot does;
-- the function stays closed to anon and authenticated.

alter table public.voice_appeals drop constraint if exists voice_appeals_source_check;
alter table public.voice_appeals
  add constraint voice_appeals_source_check
  check (source = any (array['manual', 'voice', 'csv', 'telegram', 'web']));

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
  p_created_at timestamp with time zone default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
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
     and not (p_actor_role = 'resident' and p_source in ('telegram', 'web')) then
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

  if p_lat is not null then
    v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
    v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
    v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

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
$function$;

revoke all on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz) to service_role;
