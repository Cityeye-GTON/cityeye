-- Staff can give services and topics a Kazakh name in "Настройки".
-- p_name_kk: null keeps the current name, an empty string removes it.

drop function if exists public.voice_save_service(text, uuid, text, integer, text, boolean);
drop function if exists public.voice_save_topic(text, uuid, text, uuid, boolean, text, boolean);

create function public.voice_save_service(
  p_direction_slug text,
  p_service_id uuid,
  p_name text,
  p_name_kk text,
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
  v_name_kk text := nullif(btrim(p_name_kk), '');
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and module = 'district_voice' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if v_name = '' or length(v_name) > 100 or length(v_name_kk) > 100 then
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
    insert into public.voice_services (direction_id, name, name_kk, deadline_days)
    values (v_direction.id, v_name, v_name_kk, p_deadline_days)
    returning id into v_id;
  else
    select * into v_old from public.voice_services
    where id = p_service_id and direction_id = v_direction.id
    for update;
    if not found then
      raise exception 'Служба не найдена' using errcode = 'P0002';
    end if;
    if p_name_kk is null then
      v_name_kk := v_old.name_kk;
    end if;
    if v_old.name = v_name
       and v_old.name_kk is not distinct from v_name_kk
       and v_old.deadline_days = p_deadline_days then
      return v_id;
    end if;
    update public.voice_services
    set name = v_name, name_kk = v_name_kk, deadline_days = p_deadline_days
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
      'role', p_actor_role, 'name', v_name, 'name_kk', v_name_kk, 'deadline_days', p_deadline_days,
      'old_name', v_old.name, 'old_name_kk', v_old.name_kk, 'old_deadline_days', v_old.deadline_days
    )
  );

  return v_id;
end;
$$;

create function public.voice_save_topic(
  p_direction_slug text,
  p_topic_id uuid,
  p_name text,
  p_name_kk text,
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
  v_name_kk text := nullif(btrim(p_name_kk), '');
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

  if v_name = '' or length(v_name) > 100 or length(v_name_kk) > 100 then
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
    insert into public.voice_topics (direction_id, service_id, name, name_kk, is_active, sort_order)
    select v_direction.id, p_service_id, v_name, v_name_kk, v_active, coalesce(max(sort_order), 0) + 10
    from public.voice_topics where direction_id = v_direction.id
    returning id into v_id;
  else
    select * into v_old from public.voice_topics
    where id = p_topic_id and direction_id = v_direction.id
    for update;
    if not found then
      raise exception 'Тема не найдена' using errcode = 'P0002';
    end if;
    if p_name_kk is null then
      v_name_kk := v_old.name_kk;
    end if;
    if v_old.name = v_name
       and v_old.name_kk is not distinct from v_name_kk
       and v_old.service_id = p_service_id
       and v_old.is_active = v_active then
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
    set name = v_name, name_kk = v_name_kk, service_id = p_service_id, is_active = v_active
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
      'role', p_actor_role, 'name', v_name, 'name_kk', v_name_kk, 'service_id', p_service_id, 'is_active', v_active,
      'old_name', v_old.name, 'old_name_kk', v_old.name_kk, 'old_service_id', v_old.service_id, 'old_is_active', v_old.is_active
    )
  );

  return v_id;
end;
$$;

revoke all on function public.voice_save_service(text, uuid, text, text, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.voice_save_topic(text, uuid, text, text, uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_save_service(text, uuid, text, text, integer, text, boolean) to service_role;
grant execute on function public.voice_save_topic(text, uuid, text, text, uuid, boolean, text, boolean) to service_role;
