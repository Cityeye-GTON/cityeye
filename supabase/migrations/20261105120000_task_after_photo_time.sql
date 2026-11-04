-- Carrier reaction time is measured to the moment the "after" photo arrives,
-- not to the employee's confirmation, which the carrier doesn't control.

alter table public.waste_tasks add column if not exists after_photo_at timestamptz;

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
      after_photo_at = now(),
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

-- A rejected photo doesn't count as a reaction: the clock keeps running.
create or replace function public.waste_review_task(
  p_task_id uuid,
  p_approve boolean,
  p_note text default null,
  p_demo_role text default null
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
  v_status text;
begin
  select * into v_task from public.waste_tasks where id = p_task_id for update;
  if not found then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  select * into v_site from public.waste_sites where id = v_task.site_id;

  v_role := public.waste_actor_role(v_site.direction_id, v_site.is_demo, p_demo_role);
  if v_role not in ('inspector', 'akimat') then
    raise exception 'Проверяет только сотрудник' using errcode = '42501';
  end if;
  if v_task.status <> 'needs_review' then
    raise exception 'Задание не на проверке' using errcode = 'P0001';
  end if;

  v_status := case when p_approve then 'done' else 'open' end;

  update public.waste_tasks
  set status = v_status,
      review_note = left(p_note, 500),
      closed_at = case when p_approve then now() end,
      after_photo_at = case when p_approve then after_photo_at end
  where id = p_task_id;

  if p_approve then
    perform public.waste_apply_status(v_task.site_id, 'clean', v_task.after_photo_url, v_role);
  end if;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id,
    false,
    'manual_review',
    case
      when p_approve then format('Площадка %s: сотрудник подтвердил вывоз', v_site.code)
      else format('Площадка %s: сотрудник вернул задание в работу', v_site.code)
    end,
    'waste_task',
    p_task_id,
    jsonb_build_object('approved', p_approve, 'role', v_role)
  );

  return jsonb_build_object('status', v_status);
end;
$$;

revoke all on function public.waste_close_task(uuid, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.waste_close_task(uuid, text, text, text, text, boolean)
  to service_role;
