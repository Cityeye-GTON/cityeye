-- The leadership's instruction on a waste task, as for district problems: a
-- note, an optional new deadline, a Telegram message to the assignee and the
-- staff, and a line in the log. Closing the task stays with the carrier and
-- the inspector.

alter table public.waste_tasks add column if not exists leader_note text;
alter table public.waste_tasks add column if not exists leader_note_at timestamptz;

create or replace function public.waste_leader_instruction(
  p_task_id uuid,
  p_note text,
  p_due_at timestamptz,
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
  v_demo_enabled boolean;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), '');
  v_old_due timestamptz;
  v_body text;
begin
  if p_actor_role not in ('leader', 'akimat') then
    raise exception 'Давать поручения может руководство или акимат' using errcode = '42501';
  end if;
  if v_note is null then
    raise exception 'Напишите поручение' using errcode = 'P0001';
  end if;

  select * into v_task from public.waste_tasks where id = p_task_id for update;
  if not found then
    raise exception 'Задача не найдена' using errcode = 'P0002';
  end if;
  select * into v_site from public.waste_sites where id = v_task.site_id;
  if p_via_demo then
    select coalesce((settings ->> 'demo_enabled')::boolean, false) into v_demo_enabled
    from public.directions where id = v_site.direction_id;
    if not (v_site.is_demo and v_demo_enabled) then
      raise exception 'Демо-роль работает только с демо-данными' using errcode = '42501';
    end if;
  end if;
  if v_task.status = 'done' then
    raise exception 'Задача уже закрыта' using errcode = 'P0001';
  end if;
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'Новый срок должен быть в будущем' using errcode = 'P0001';
  end if;

  v_old_due := v_task.due_at;
  update public.waste_tasks
  set leader_note = v_note,
      leader_note_at = now(),
      due_at = coalesce(p_due_at, due_at)
  where id = p_task_id;

  -- The log summary is shown to everyone who opens the site; the note is not.
  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id, false, 'leader_instruction',
    format('Поручение руководства по площадке %s', v_site.code),
    'waste_task', p_task_id,
    jsonb_build_object('role', p_actor_role, 'note', v_note, 'old_due_at', v_old_due, 'due_at', p_due_at)
  );

  v_body := format(E'Поручение руководства: площадка %s, %s\n%s', v_site.code, v_site.address, v_note)
    || case when p_due_at is not null
         then format(E'\nНовый срок: %s', to_char(p_due_at at time zone 'Asia/Almaty', 'DD.MM.YYYY HH24:MI'))
         else '' end;

  insert into public.telegram_outbox (chat_id, body)
  select distinct c.chat_id, v_body
  from public.telegram_user_chats c
  where not v_site.is_demo
    and (
      c.user_id = v_task.assignee_id
      or c.user_id in (
        select m.user_id from public.direction_members m
        where m.direction_id = v_site.direction_id and m.role in ('akimat', 'inspector')
      )
    );

  return jsonb_build_object('task_id', p_task_id, 'due_at', coalesce(p_due_at, v_old_due));
end;
$$;

revoke all on function public.waste_leader_instruction(uuid, text, timestamptz, text, boolean) from public, anon, authenticated;
grant execute on function public.waste_leader_instruction(uuid, text, timestamptz, text, boolean) to service_role;
