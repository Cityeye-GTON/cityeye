-- Who is responsible: a task goes to a particular carrier, and a problem shows that
-- a service has taken it on and what it has done so far.
--
-- Updates are public, like the note that closes a problem, so the server scrubs
-- personal data from them first.

alter table public.waste_tasks
  add column if not exists assignee_id uuid references public.profiles (id) on delete set null,
  add column if not exists assigned_at timestamptz;

create index if not exists waste_tasks_assignee_idx
  on public.waste_tasks (assignee_id)
  where status <> 'done';

alter table public.voice_problems
  add column if not exists in_progress_at timestamptz;

create table if not exists public.voice_problem_updates (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.voice_problems (id) on delete cascade,
  note text,
  started boolean not null default false,
  author_role text not null,
  created_at timestamptz not null default now()
);

create index if not exists voice_problem_updates_problem_idx
  on public.voice_problem_updates (problem_id, created_at desc);

alter table public.voice_problem_updates enable row level security;
revoke all on public.voice_problem_updates from anon, authenticated;
grant all on public.voice_problem_updates to service_role;

-- Null assignee takes the task off everyone. The log holds no names.
create or replace function public.waste_assign_task(
  p_task_id uuid,
  p_assignee_id uuid,
  p_actor_role text,
  p_actor_user_id uuid,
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
begin
  if p_via_demo then
    raise exception 'Назначать исполнителя можно только из аккаунта' using errcode = '42501';
  end if;
  if p_actor_role not in ('inspector', 'akimat') then
    raise exception 'Назначать исполнителя может сотрудник' using errcode = '42501';
  end if;

  select * into v_task from public.waste_tasks where id = p_task_id for update;
  if not found then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  if v_task.status = 'done' then
    raise exception 'Задание уже закрыто' using errcode = 'P0001';
  end if;

  select * into v_site from public.waste_sites where id = v_task.site_id;

  if p_assignee_id is not null and not exists (
    select 1 from public.direction_members
    where direction_id = v_site.direction_id and user_id = p_assignee_id and role = 'carrier'
  ) then
    raise exception 'Исполнителем может быть только перевозчик этого направления'
      using errcode = 'P0001';
  end if;

  if v_task.assignee_id is not distinct from p_assignee_id then
    return jsonb_build_object('assignee_id', p_assignee_id);
  end if;

  update public.waste_tasks
  set assignee_id = p_assignee_id,
      assigned_at = case when p_assignee_id is null then null else now() end
  where id = p_task_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id, false, 'task_assigned',
    case
      when p_assignee_id is null then format('Площадка %s: исполнитель снят с задания', v_site.code)
      else format('Площадка %s: назначен исполнитель', v_site.code)
    end,
    'waste_task', p_task_id,
    jsonb_build_object('assignee_id', p_assignee_id, 'old_assignee_id', v_task.assignee_id, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('assignee_id', p_assignee_id);
end;
$$;

-- The service takes a problem on, or says what has been done so far.
create or replace function public.voice_add_problem_update(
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
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), '');
  v_started boolean;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('service', 'akimat') then
    raise exception 'Отвечать на проблему может служба или акимат' using errcode = '42501';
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

  v_started := v_problem.in_progress_at is null;
  if not v_started and v_note is null then
    raise exception 'Напишите комментарий' using errcode = 'P0001';
  end if;

  if v_started then
    update public.voice_problems set in_progress_at = now() where id = p_problem_id;
  end if;

  insert into public.voice_problem_updates (problem_id, note, started, author_role)
  values (p_problem_id, v_note, v_started, p_actor_role);

  select name into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_updated',
    case
      when v_started then format('Системная проблема «%s» взята в работу', v_topic)
      else format('Системная проблема «%s»: новый комментарий', v_topic)
    end,
    'voice_problem', p_problem_id, jsonb_build_object('role', p_actor_role)
  );

  return jsonb_build_object('started', v_started);
end;
$$;

revoke all on function public.waste_assign_task(uuid, uuid, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.voice_add_problem_update(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.waste_assign_task(uuid, uuid, text, uuid, boolean) to service_role;
grant execute on function public.voice_add_problem_update(uuid, text, text, boolean) to service_role;
