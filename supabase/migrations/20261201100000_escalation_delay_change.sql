-- P7 review fix: shortening a level's hours does not reach old overdue work.
--
-- escalation_due_levels counts a level only for work whose due_at + delay_hours
-- is not earlier than the level's enabled_at. enabled_at used to move only when
-- a level went from off to on, so lowering the hours of a level that was already
-- on (72 h → 24 h) sent every task overdue 24–72 h to that level on the next run.
--
-- escalation_update_levels: copied from 20261130100100_escalation_rules.sql with
-- one change — enabled_at also moves to now() when an enabled level stays on and
-- its delay_hours goes down. Raising the hours does not move it.
-- create or replace keeps the existing grants; they are restated below.

-- p_levels: [{level, name, delay_hours, enabled}, …]; levels not listed stay as
-- they are. Level 1 stays on; a level can be on only if the one below is on.
-- enabled_at moves when a level goes from off to on, or when a level that stays
-- on gets fewer hours, so old overdue tasks do not reach it.
create or replace function public.escalation_update_levels(
  p_direction_slug text,
  p_levels jsonb,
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
  v_item jsonb;
  v_level integer;
  v_name text;
  v_hours numeric;
  v_enabled boolean;
  v_old public.escalation_levels%rowtype;
  v_seen integer[] := '{}';
  v_lines text[] := '{}';
  v_parts text[];
  v_changes jsonb := '[]'::jsonb;
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and is_active
  for update;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if jsonb_typeof(p_levels) is distinct from 'array' or jsonb_array_length(p_levels) = 0 then
    raise exception 'Нет изменений' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_levels) loop
    if jsonb_typeof(v_item) <> 'object'
       or jsonb_typeof(v_item -> 'level') is distinct from 'number'
       or (v_item ->> 'level') not in ('1', '2', '3') then
      raise exception 'Ступень: от 1 до 3' using errcode = 'P0001';
    end if;
    v_level := (v_item ->> 'level')::integer;
    if v_level = any (v_seen) then
      raise exception 'Ступень % указана дважды', v_level using errcode = 'P0001';
    end if;
    v_seen := v_seen || v_level;

    if jsonb_typeof(v_item -> 'enabled') is distinct from 'boolean' then
      raise exception 'Ступень %: укажите, включена ли она', v_level using errcode = 'P0001';
    end if;
    v_enabled := (v_item ->> 'enabled')::boolean;

    v_name := nullif(btrim(coalesce(v_item ->> 'name', '')), '');
    if v_name is not null and char_length(v_name) > 60 then
      raise exception 'Ступень %: название до 60 знаков', v_level using errcode = 'P0001';
    end if;
    if v_enabled and v_name is null then
      raise exception 'Ступень %: укажите название', v_level using errcode = 'P0001';
    end if;

    v_hours := null;
    if jsonb_typeof(v_item -> 'delay_hours') is not null and jsonb_typeof(v_item -> 'delay_hours') <> 'null' then
      if jsonb_typeof(v_item -> 'delay_hours') <> 'number' then
        raise exception 'Ступень %: часы — целое число', v_level using errcode = 'P0001';
      end if;
      v_hours := (v_item ->> 'delay_hours')::numeric;
      if v_hours <> trunc(v_hours) then
        raise exception 'Ступень %: часы — целое число', v_level using errcode = 'P0001';
      end if;
      if v_hours < 0 or v_hours > 720 then
        raise exception 'Ступень %: часы после срока от 0 до 720', v_level using errcode = 'P0001';
      end if;
    elsif v_enabled then
      raise exception 'Ступень %: укажите, через сколько часов после срока', v_level using errcode = 'P0001';
    end if;

    select * into v_old from public.escalation_levels
    where direction_id = v_direction.id and level = v_level
    for update;
    v_hours := coalesce(v_hours, v_old.delay_hours, 0);
    -- Switching a level off without a name keeps the name it had.
    if not v_enabled and v_name is null then
      v_name := v_old.name;
    end if;

    -- Unchanged, or an empty level that is still off: nothing to save.
    if v_old.direction_id is not null
       and v_old.name is not distinct from v_name
       and v_old.delay_hours = v_hours
       and v_old.enabled = v_enabled then
      continue;
    end if;
    if v_old.direction_id is null and not v_enabled and v_name is null and v_hours = 0 then
      continue;
    end if;

    insert into public.escalation_levels (direction_id, level, name, delay_hours, enabled, enabled_at, updated_at)
    values (
      v_direction.id, v_level, v_name, v_hours::integer, v_enabled,
      case when v_enabled then now() end, now()
    )
    on conflict (direction_id, level) do update
    set name = excluded.name,
        delay_hours = excluded.delay_hours,
        enabled = excluded.enabled,
        enabled_at = case
          when excluded.enabled and not public.escalation_levels.enabled then now()
          when excluded.enabled and excluded.delay_hours < public.escalation_levels.delay_hours then now()
          else public.escalation_levels.enabled_at
        end,
        updated_at = now();

    v_parts := '{}';
    if v_old.enabled is distinct from v_enabled then
      v_parts := v_parts || case when v_enabled then 'включена' else 'выключена' end;
    end if;
    if v_old.name is distinct from v_name then
      v_parts := v_parts || format('название «%s» → «%s»', coalesce(v_old.name, 'не задано'), coalesce(v_name, 'не задано'));
    end if;
    if v_old.delay_hours is distinct from v_hours::integer then
      v_parts := v_parts || format('часов после срока: %s → %s', coalesce(v_old.delay_hours::text, 'не задано'), v_hours::integer);
    end if;
    v_lines := v_lines || format('Ступень %s: %s', v_level, array_to_string(v_parts, ', '));
    v_changes := v_changes || jsonb_build_array(jsonb_build_object(
      'level', v_level,
      'from', case when v_old.direction_id is null then null else jsonb_build_object(
        'name', v_old.name, 'delay_hours', v_old.delay_hours, 'enabled', v_old.enabled) end,
      'to', jsonb_build_object('name', v_name, 'delay_hours', v_hours::integer, 'enabled', v_enabled)
    ));
  end loop;

  if not exists (
    select 1 from public.escalation_levels
    where direction_id = v_direction.id and level = 1 and enabled
  ) then
    raise exception 'Ступень 1 выключить нельзя' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.escalation_levels l
    where l.direction_id = v_direction.id and l.enabled and l.level > 1
      and not exists (
        select 1 from public.escalation_levels b
        where b.direction_id = v_direction.id and b.level = l.level - 1 and b.enabled
      )
  ) then
    raise exception 'Ступени включаются по порядку: сначала включите предыдущую' using errcode = 'P0001';
  end if;

  if cardinality(v_lines) > 0 then
    insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
    values (
      v_direction.id, false, 'settings_changed',
      format('Изменены сообщения о просрочке. %s', array_to_string(v_lines, '; ')),
      jsonb_build_object('role', p_actor_role, 'section', 'overdue_levels', 'levels', v_changes)
    );
  end if;

  return public.escalation_get_levels(p_direction_slug);
end;
$$;

revoke all on function public.escalation_update_levels(text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.escalation_update_levels(text, jsonb, text, boolean) to service_role;
