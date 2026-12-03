-- Fix after review of 20261203100100_voice_routing_rules.sql: a demo visitor
-- can't change «Кому передавать». Rules have no demo/live split, so a demo
-- change would send real residents' problems to another service. Only the
-- demo check is added; the rest of voice_routing_set_rule is unchanged.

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
  -- Rules have no demo copy: they route real problems, so a demo visitor never changes them.
  if p_via_demo then
    raise exception 'В демо-режиме правила передачи не меняются' using errcode = '42501';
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

revoke all on function public.voice_routing_set_rule(text, uuid, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_routing_set_rule(text, uuid, uuid, uuid, text, boolean) to service_role;
