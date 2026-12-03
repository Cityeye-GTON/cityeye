-- «Голос района»: тема, предложенная по тексту жителя, ждёт оператора.
--
-- An appeal whose topic came from the model is 'pending': it gets its number but
-- does not join or create systemic problems until an operator (or akimat member)
-- confirms the topic, or until topic_review_hours pass (pg_cron confirms it then).
-- Setting topic_review_direct (mode B) sends confident suggestions straight on;
-- 'low' or missing confidence still waits for a person. Site and button appeals
-- are 'resident' and confirmed at once, exactly as before.
--
-- The join/create logic of voice_submit_appeal (20261117100000) moves unchanged
-- into voice_attach_appeal, with two necessary differences:
--   * pending appeals are never counted or swept into a new problem;
--   * an appeal confirmed later counts neighbours up to the moment of
--     confirmation (the window ends at topic_confirmed_at, not created_at).

alter table public.voice_appeals
  add column if not exists topic_status text not null default 'confirmed'
    constraint voice_appeals_topic_status_check check (topic_status in ('pending', 'confirmed')),
  add column if not exists topic_source text not null default 'resident'
    constraint voice_appeals_topic_source_check check (topic_source in ('resident', 'model')),
  add column if not exists topic_confidence text
    constraint voice_appeals_topic_confidence_check check (topic_confidence in ('high', 'low')),
  add column if not exists topic_confirmed_at timestamptz;

create index if not exists voice_appeals_topic_pending_idx
  on public.voice_appeals (created_at)
  where topic_status = 'pending';

-- Join an open systemic problem nearby, or create one when enough similar
-- appeals have gathered. Called once per appeal, when its topic is confirmed.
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
  select * into v_appeal from public.voice_appeals where id = p_appeal_id;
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
        select * into v_service from public.voice_services where id = v_topic.service_id;

        insert into public.voice_problems (
          direction_id, topic_id, service_id, district_id, center_lat, center_lng,
          appeal_count, is_demo, due_at
        )
        values (
          v_direction.id, v_appeal.topic_id, v_topic.service_id, v_district_id,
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

-- Two new parameters with defaults; the old signature goes so calls stay unambiguous.
drop function if exists public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz);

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
  p_created_at timestamp with time zone default null,
  p_topic_source text default 'resident',
  p_topic_confidence text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_direction public.directions%rowtype;
  v_topic public.voice_topics%rowtype;
  v_is_demo boolean := p_via_demo;
  v_at timestamptz := coalesce(p_created_at, now());
  v_appeal_id uuid;
  v_district_id uuid;
  v_confidence text;
  v_status text := 'confirmed';
  v_attach jsonb := jsonb_build_object('problem_id', null, 'problem_created', false);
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
  if p_topic_source is null or p_topic_source not in ('resident', 'model') then
    raise exception 'Неизвестный источник темы' using errcode = 'P0001';
  end if;
  if p_topic_confidence is not null and p_topic_confidence not in ('high', 'low') then
    raise exception 'Неизвестная уверенность' using errcode = 'P0001';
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

  -- Model topics wait for a person in mode A, and always when not confident.
  if p_topic_source = 'model' then
    v_confidence := p_topic_confidence;
    if not coalesce((v_direction.settings ->> 'topic_review_direct')::boolean, false)
       or v_confidence is distinct from 'high' then
      v_status := 'pending';
    end if;
  end if;

  v_district_id := public.voice_find_district(v_direction.id, p_lat, p_lng, p_address);

  insert into public.voice_appeals (
    direction_id, topic_id, district_id, lat, lng, address, body, source, is_demo, created_at,
    topic_status, topic_source, topic_confidence
  )
  values (
    v_direction.id, p_topic_id, v_district_id, p_lat, p_lng,
    nullif(btrim(p_address), ''), nullif(btrim(p_body), ''), p_source, v_is_demo, v_at,
    v_status, p_topic_source, v_confidence
  )
  returning id into v_appeal_id;

  if p_topic_source = 'model' then
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_direction.id, 'ai_topic_suggested',
      format('Тема обращения определена по тексту жителя: «%s», уверенность: %s. %s',
        v_topic.name,
        case v_confidence when 'high' then 'высокая' else 'низкая' end,
        case v_status when 'pending' then 'Ждёт проверки оператором' else 'Отправлено сразу' end),
      'voice_appeal', v_appeal_id,
      jsonb_build_object('topic_id', p_topic_id, 'topic', v_topic.name,
        'confidence', v_confidence, 'topic_status', v_status)
    );
  end if;

  if v_status = 'confirmed' then
    v_attach := public.voice_attach_appeal(v_appeal_id);
  end if;

  return jsonb_build_object(
    'appeal_id', v_appeal_id,
    'district', (select name from public.voice_districts where id = v_district_id),
    'problem_id', v_attach -> 'problem_id',
    'problem_created', coalesce((v_attach ->> 'problem_created')::boolean, false),
    'topic_status', v_status
  );
end;
$function$;

-- An operator or akimat member confirms the suggested topic or picks another.
create or replace function public.voice_confirm_topic(
  p_appeal_id uuid,
  p_topic_id uuid,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appeal public.voice_appeals%rowtype;
  v_direction public.directions%rowtype;
  v_old_topic public.voice_topics%rowtype;
  v_topic public.voice_topics%rowtype;
  v_attach jsonb;
  v_changed boolean;
begin
  if p_actor_role is null or p_actor_role not in ('operator', 'akimat') then
    raise exception 'Проверить тему может оператор или акимат' using errcode = '42501';
  end if;

  select * into v_appeal from public.voice_appeals where id = p_appeal_id for update;
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;
  select * into v_direction from public.directions where id = v_appeal.direction_id;
  if v_direction.module <> 'district_voice' then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;
  if p_via_demo then
    if not (v_appeal.is_demo and coalesce((v_direction.settings ->> 'demo_enabled')::boolean, false)) then
      raise exception 'Демо-роль работает только с демо-данными' using errcode = '42501';
    end if;
  end if;

  if v_appeal.topic_status <> 'pending' then
    return jsonb_build_object(
      'already', true,
      'appeal_id', v_appeal.id,
      'topic_status', v_appeal.topic_status,
      'problem_id', v_appeal.problem_id
    );
  end if;

  select * into v_topic from public.voice_topics
  where id = p_topic_id and direction_id = v_direction.id and is_active;
  if not found then
    raise exception 'Тема не найдена' using errcode = 'P0001';
  end if;
  select * into v_old_topic from public.voice_topics where id = v_appeal.topic_id;
  v_changed := v_appeal.topic_id <> p_topic_id;

  update public.voice_appeals
  set topic_id = p_topic_id, topic_status = 'confirmed', topic_confirmed_at = now()
  where id = p_appeal_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_direction.id, false,
    case when v_changed then 'topic_changed' else 'topic_confirmed' end,
    case when v_changed
      then format('Тема обращения изменена: «%s» → «%s»', v_old_topic.name, v_topic.name)
      else format('Тема обращения подтверждена: «%s»', v_topic.name)
    end,
    'voice_appeal', p_appeal_id,
    jsonb_build_object('role', p_actor_role, 'from_topic_id', v_old_topic.id, 'from_topic', v_old_topic.name,
      'topic_id', v_topic.id, 'topic', v_topic.name)
  );

  v_attach := public.voice_attach_appeal(p_appeal_id);

  return jsonb_build_object(
    'appeal_id', p_appeal_id,
    'topic_status', 'confirmed',
    'changed', v_changed,
    'problem_id', v_attach -> 'problem_id',
    'problem_created', coalesce((v_attach ->> 'problem_created')::boolean, false)
  );
end;
$$;

-- pg_cron: a suggested topic nobody checked in topic_review_hours goes on as is.
create or replace function public.voice_auto_confirm_topics()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_done integer := 0;
begin
  for v_row in
    select a.id, a.direction_id, t.name as topic_name,
      coalesce((d.settings ->> 'topic_review_hours')::integer, 4) as hours
    from public.voice_appeals a
    join public.directions d on d.id = a.direction_id
    join public.voice_topics t on t.id = a.topic_id
    where a.topic_status = 'pending'
      and a.created_at <= now() - make_interval(hours => coalesce((d.settings ->> 'topic_review_hours')::integer, 4))
    order by a.created_at
    for update of a skip locked
  loop
    update public.voice_appeals
    set topic_status = 'confirmed', topic_confirmed_at = now()
    where id = v_row.id;

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id, 'topic_auto_confirmed',
      format('Тему обращения не проверили за %s ч, принята предложенная: «%s»', v_row.hours, v_row.topic_name),
      'voice_appeal', v_row.id,
      jsonb_build_object('topic', v_row.topic_name, 'hours', v_row.hours)
    );

    perform public.voice_attach_appeal(v_row.id);
    v_done := v_done + 1;
  end loop;

  return v_done;
end;
$$;

-- Same rules, with the two settings of topic review for «Голос района».
create or replace function public.direction_update_settings(
  p_direction_slug text,
  p_changes jsonb,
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
  v_key text;
  v_value jsonb;
  v_field record;
  v_number numeric;
  v_old jsonb;
  v_changed jsonb := '{}'::jsonb;
  v_lines text[] := '{}';
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and is_active
  for update;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Нет изменений' using errcode = 'P0001';
  end if;

  for v_key, v_value in select * from jsonb_each(p_changes) loop
    select * into v_field
    from (values
      ('waste_sites', 'status_stale_hours', 'Статус устаревает через, ч', 1, 720, 'number'),
      ('waste_sites', 'carrier_deadline_hours', 'Срок перевозчику, ч', 1, 720, 'number'),
      ('waste_sites', 'reminder_hours', 'Напоминание до срока, ч', 1, 72, 'number'),
      ('waste_sites', 'repeat_overflow_count', 'Переполнений для рекомендации', 2, 100, 'number'),
      ('district_voice', 'systemic_min_reports', 'Обращений для системной проблемы', 2, 100, 'number'),
      ('district_voice', 'systemic_radius_m', 'Радиус, м', 50, 5000, 'number'),
      ('district_voice', 'systemic_window_days', 'Период, дней', 1, 365, 'number'),
      ('district_voice', 'topic_review_direct', 'Отправлять сразу, без проверки оператором', null, null, 'boolean'),
      ('district_voice', 'topic_review_hours', 'Тема принимается без проверки через, ч', 1, 48, 'number')
    ) as f(module, key, label, min_value, max_value, kind)
    where f.module = v_direction.module and f.key = v_key;
    if not found then
      raise exception 'Неизвестная настройка' using errcode = 'P0001';
    end if;

    if v_field.kind = 'boolean' then
      if jsonb_typeof(v_value) <> 'boolean' then
        raise exception '%: нужно «да» или «нет»', v_field.label using errcode = 'P0001';
      end if;
      v_old := v_direction.settings -> v_key;
      if v_old is distinct from v_value then
        v_changed := v_changed || jsonb_build_object(
          v_key, jsonb_build_object('from', v_old, 'to', v_value)
        );
        v_lines := v_lines || format('%s: %s → %s', v_field.label,
          case v_old #>> '{}' when 'true' then 'да' when 'false' then 'нет' else 'не задано' end,
          case when (v_value #>> '{}')::boolean then 'да' else 'нет' end);
        v_direction.settings := v_direction.settings || jsonb_build_object(v_key, v_value);
      end if;
      continue;
    end if;

    if jsonb_typeof(v_value) <> 'number' then
      raise exception '%: нужно целое число', v_field.label using errcode = 'P0001';
    end if;
    v_number := (v_value #>> '{}')::numeric;
    if v_number <> trunc(v_number) then
      raise exception '%: нужно целое число', v_field.label using errcode = 'P0001';
    end if;
    if v_number < v_field.min_value or v_number > v_field.max_value then
      raise exception '%: от % до %', v_field.label, v_field.min_value, v_field.max_value
        using errcode = 'P0001';
    end if;

    v_old := v_direction.settings -> v_key;
    if v_old is distinct from v_value then
      v_changed := v_changed || jsonb_build_object(
        v_key, jsonb_build_object('from', v_old, 'to', v_value)
      );
      v_lines := v_lines || format('%s: %s → %s', v_field.label, coalesce(v_old #>> '{}', 'не задано'), v_number);
      v_direction.settings := v_direction.settings || jsonb_build_object(v_key, v_value);
    end if;
  end loop;

  if v_changed = '{}'::jsonb then
    return v_direction.settings;
  end if;

  update public.directions set settings = v_direction.settings where id = v_direction.id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'settings_changed',
    format('Изменены настройки. %s', array_to_string(v_lines, '; ')),
    jsonb_build_object('role', p_actor_role, 'changes', v_changed)
  );

  return v_direction.settings;
end;
$$;

revoke all on function public.voice_attach_appeal(uuid) from public, anon, authenticated;
revoke all on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.voice_confirm_topic(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_auto_confirm_topics() from public, anon, authenticated;
revoke all on function public.direction_update_settings(text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_attach_appeal(uuid) to service_role;
grant execute on function public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz, text, text) to service_role;
grant execute on function public.voice_confirm_topic(uuid, uuid, text, boolean) to service_role;
grant execute on function public.voice_auto_confirm_topics() to service_role;
grant execute on function public.direction_update_settings(text, jsonb, text, boolean) to service_role;

select cron.schedule('voice-topic-review', '*/5 * * * *', 'select public.voice_auto_confirm_topics()');
