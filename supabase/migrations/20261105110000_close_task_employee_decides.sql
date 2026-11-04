-- Two changes to closing a task:
--   1. Every close goes to an employee. The photo check is only a hint shown
--      next to the photos and never closes a task by itself.
--   2. Only the server can call this. It verifies who is acting and passes the
--      role in, so a client can't claim a role or a photo check result.

drop function if exists public.waste_close_task(uuid, text, text, text, text);

create or replace function public.waste_close_task(
  p_task_id uuid,
  p_after_photo_url text,
  p_photo_check text,
  p_photo_check_note text,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
  v_role text;
begin
  select * into v_task from public.waste_tasks where id = p_task_id for update;
  if not found then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  select * into v_site from public.waste_sites where id = v_task.site_id;

  -- Demo roles still work only on demo sites of a direction with demo enabled.
  v_role := case
    when p_via_demo then public.waste_actor_role(v_site.direction_id, v_site.is_demo, p_actor_role)
    else p_actor_role
  end;

  if v_role not in ('inspector', 'carrier', 'akimat') then
    raise exception 'Закрыть задание может перевозчик или сотрудник' using errcode = '42501';
  end if;
  if v_task.status <> 'open' then
    raise exception 'Задание уже не открыто' using errcode = 'P0001';
  end if;
  perform public.waste_require_photo(p_after_photo_url, '«после»');
  if p_photo_check not in ('match', 'mismatch', 'doubt', 'unavailable') then
    raise exception 'Неизвестный результат проверки' using errcode = 'P0001';
  end if;

  update public.waste_tasks
  set status = 'needs_review',
      after_photo_url = p_after_photo_url,
      photo_check = p_photo_check,
      photo_check_note = left(p_photo_check_note, 500)
  where id = p_task_id;

  insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id,
    'employee_confirms_close',
    format('Площадка %s: фото «после» получено, задание передано сотруднику', v_site.code),
    'waste_task',
    p_task_id,
    jsonb_build_object('photo_check', p_photo_check, 'closed_by_role', v_role)
  );

  return jsonb_build_object('status', 'needs_review', 'photo_check', p_photo_check);
end;
$$;

revoke all on function public.waste_close_task(uuid, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.waste_close_task(uuid, text, text, text, text, boolean)
  to service_role;
