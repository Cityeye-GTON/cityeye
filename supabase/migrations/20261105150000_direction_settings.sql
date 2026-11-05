-- The "Настройки" screen: staff change rule parameters and the topic and service
-- directories themselves. Only the server calls these, after checking who is
-- acting, and every change goes to the log with its old and new values.
--
-- New values apply to what happens next: open tasks and problems keep their deadline.

create or replace function public.direction_assert_can_configure(
  p_direction public.directions,
  p_actor_role text,
  p_via_demo boolean
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_via_demo and not coalesce((p_direction.settings ->> 'demo_enabled')::boolean, false) then
    raise exception 'Демо-режим выключен' using errcode = '42501';
  end if;
  if not (
    (p_direction.module = 'waste_sites' and p_actor_role in ('inspector', 'akimat'))
    or (p_direction.module = 'district_voice' and p_actor_role = 'akimat')
  ) then
    raise exception 'Менять настройки может только ответственный сотрудник' using errcode = '42501';
  end if;
end;
$$;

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
      ('waste_sites', 'status_stale_hours', 'Статус устаревает через, ч', 1, 720),
      ('waste_sites', 'carrier_deadline_hours', 'Срок перевозчику, ч', 1, 720),
      ('district_voice', 'systemic_min_reports', 'Обращений для системной проблемы', 2, 100),
      ('district_voice', 'systemic_radius_m', 'Радиус, м', 50, 5000),
      ('district_voice', 'systemic_window_days', 'Период, дней', 1, 365)
    ) as f(module, key, label, min_value, max_value)
    where f.module = v_direction.module and f.key = v_key;
    if not found then
      raise exception 'Неизвестная настройка' using errcode = 'P0001';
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

create or replace function public.voice_save_service(
  p_direction_slug text,
  p_service_id uuid,
  p_name text,
  p_deadline_days integer,
  p_actor_role text,
  p_via_demo boolean
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_old public.voice_services%rowtype;
  v_id uuid := p_service_id;
  v_name text := btrim(coalesce(p_name, ''));
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and module = 'district_voice' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if v_name = '' or length(v_name) > 100 then
    raise exception 'Укажите название службы, до 100 знаков' using errcode = 'P0001';
  end if;
  if p_deadline_days is null or p_deadline_days < 1 or p_deadline_days > 365 then
    raise exception 'Срок службы: от 1 до 365 дней' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.voice_services
    where direction_id = v_direction.id and name = v_name and id is distinct from p_service_id
  ) then
    raise exception 'Служба с таким названием уже есть' using errcode = 'P0001';
  end if;

  if p_service_id is null then
    insert into public.voice_services (direction_id, name, deadline_days)
    values (v_direction.id, v_name, p_deadline_days)
    returning id into v_id;
  else
    select * into v_old from public.voice_services
    where id = p_service_id and direction_id = v_direction.id
    for update;
    if not found then
      raise exception 'Служба не найдена' using errcode = 'P0002';
    end if;
    if v_old.name = v_name and v_old.deadline_days = p_deadline_days then
      return v_id;
    end if;
    update public.voice_services
    set name = v_name, deadline_days = p_deadline_days
    where id = p_service_id;
  end if;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_direction.id, false, 'service_saved',
    case
      when p_service_id is null then format('Добавлена служба «%s», срок %s дн.', v_name, p_deadline_days)
      else format('Служба «%s»: срок %s дн.', v_name, p_deadline_days)
    end,
    'voice_service', v_id,
    jsonb_build_object(
      'role', p_actor_role, 'name', v_name, 'deadline_days', p_deadline_days,
      'old_name', v_old.name, 'old_deadline_days', v_old.deadline_days
    )
  );

  return v_id;
end;
$$;

create or replace function public.voice_save_topic(
  p_direction_slug text,
  p_topic_id uuid,
  p_name text,
  p_service_id uuid,
  p_is_active boolean,
  p_actor_role text,
  p_via_demo boolean
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_old public.voice_topics%rowtype;
  v_service text;
  v_id uuid := p_topic_id;
  v_name text := btrim(coalesce(p_name, ''));
  v_active boolean := coalesce(p_is_active, true);
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and module = 'district_voice' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  -- Serialize per direction so two people can't switch off the last two topics.
  perform pg_advisory_xact_lock(hashtext('voice_topics:' || v_direction.id::text));

  if v_name = '' or length(v_name) > 100 then
    raise exception 'Укажите название темы, до 100 знаков' using errcode = 'P0001';
  end if;
  select name into v_service from public.voice_services
  where id = p_service_id and direction_id = v_direction.id;
  if not found then
    raise exception 'Выберите службу' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.voice_topics
    where direction_id = v_direction.id and name = v_name and id is distinct from p_topic_id
  ) then
    raise exception 'Тема с таким названием уже есть' using errcode = 'P0001';
  end if;

  if p_topic_id is null then
    insert into public.voice_topics (direction_id, service_id, name, is_active, sort_order)
    select v_direction.id, p_service_id, v_name, v_active, coalesce(max(sort_order), 0) + 10
    from public.voice_topics where direction_id = v_direction.id
    returning id into v_id;
  else
    select * into v_old from public.voice_topics
    where id = p_topic_id and direction_id = v_direction.id
    for update;
    if not found then
      raise exception 'Тема не найдена' using errcode = 'P0002';
    end if;
    if v_old.name = v_name and v_old.service_id = p_service_id and v_old.is_active = v_active then
      return v_id;
    end if;
    -- Residents pick a topic in the bot, so at least one has to stay.
    if not v_active and not exists (
      select 1 from public.voice_topics
      where direction_id = v_direction.id and is_active and id <> p_topic_id
    ) then
      raise exception 'Нельзя выключить последнюю тему' using errcode = 'P0001';
    end if;
    update public.voice_topics
    set name = v_name, service_id = p_service_id, is_active = v_active
    where id = p_topic_id;
  end if;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_direction.id, false, 'topic_saved',
    case
      when p_topic_id is null then format('Добавлена тема «%s», служба «%s»', v_name, v_service)
      when v_old.is_active and not v_active then format('Тема «%s» выключена', v_name)
      when not v_old.is_active and v_active then format('Тема «%s» включена', v_name)
      else format('Тема «%s»: служба «%s»', v_name, v_service)
    end,
    'voice_topic', v_id,
    jsonb_build_object(
      'role', p_actor_role, 'name', v_name, 'service_id', p_service_id, 'is_active', v_active,
      'old_name', v_old.name, 'old_service_id', v_old.service_id, 'old_is_active', v_old.is_active
    )
  );

  return v_id;
end;
$$;

-- "Голос района" has no carriers: only someone to hear about overdue problems.
create or replace function public.telegram_create_invite(
  p_direction_slug text,
  p_purpose text,
  p_actor_role text,
  p_via_demo boolean
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_token text := encode(extensions.gen_random_bytes(20), 'hex');
begin
  select * into v_direction from public.directions where slug = p_direction_slug and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('inspector', 'akimat') then
    raise exception 'Приглашать может только сотрудник' using errcode = '42501';
  end if;
  if p_via_demo and not coalesce((v_direction.settings ->> 'demo_enabled')::boolean, false) then
    raise exception 'Демо-режим выключен' using errcode = '42501';
  end if;
  if p_purpose not in ('carrier', 'escalation') then
    raise exception 'Неизвестный тип приглашения' using errcode = 'P0001';
  end if;
  if p_purpose = 'carrier' and v_direction.module <> 'waste_sites' then
    raise exception 'В этом направлении нет перевозчиков' using errcode = 'P0001';
  end if;

  insert into public.telegram_invites (token, direction_id, purpose)
  values (v_token, v_direction.id, p_purpose);

  return v_token;
end;
$$;

revoke all on function public.direction_assert_can_configure(public.directions, text, boolean) from public, anon, authenticated;
revoke all on function public.direction_update_settings(text, jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_save_service(text, uuid, text, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_save_topic(text, uuid, text, uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.direction_update_settings(text, jsonb, text, boolean) to service_role;
grant execute on function public.voice_save_service(text, uuid, text, integer, text, boolean) to service_role;
grant execute on function public.voice_save_topic(text, uuid, text, uuid, boolean, text, boolean) to service_role;
