-- P2 final review: «Нет» on a waste ticket whose old task is done while the
-- site already has a newer active task. Reopening the old task broke the
-- unique index waste_tasks_one_active_per_site_idx (23505). Now the old task
-- stays closed; the answer is recorded on the ticket (confirm_answer = false,
-- confirmed_at); automation_log gets rule 'resident_says_unsolved' on the active
-- task (details: code, old_task_id, old_closed_at); the answer's stage is the
-- active task's stage. The site's map status is not changed.
-- Otherwise ticket_confirm behaves as before.
--
-- ticket_confirm_by_chat stores as last_stage the stage the notifier computes,
-- so the case above does not queue a second message.
-- Grants are unchanged: create or replace keeps them (service_role only).

create or replace function public.ticket_confirm(p_code text, p_secret uuid, p_solved boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_details jsonb;
  v_problem public.voice_problems%rowtype;
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
  v_topic text;
  v_hours numeric;
  v_due_at timestamptz;
  v_active public.waste_tasks%rowtype;
  v_active_stage text;
begin
  select * into v_ticket from public.public_tickets
  where code = public.ticket_normalize_code(p_code)
  for update;
  if not found or p_secret is null or p_secret <> v_ticket.secret then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;
  if p_solved is null then
    raise exception 'Нужен ответ: решено или нет' using errcode = 'P0001';
  end if;
  if v_ticket.confirm_answer is not null then
    raise exception 'Ответ уже принят' using errcode = 'P0001';
  end if;

  v_details := public.ticket_details(v_ticket);
  if v_details is null or not coalesce((v_details ->> 'can_confirm')::boolean, false) then
    raise exception 'Ответить можно после того, как обращение решено' using errcode = 'P0001';
  end if;

  update public.public_tickets
  set confirmed_at = now(),
      confirm_answer = p_solved,
      reopened_at = case when p_solved then null else now() end
  where code = v_ticket.code;

  if not p_solved then
    if v_details ->> 'entity_type' = 'voice_problem' then
      select * into v_problem from public.voice_problems
      where id = (v_details ->> 'entity_id')::uuid
      for update;
      if not found or v_problem.status <> 'resolved' then
        raise exception 'Нечего возвращать в работу' using errcode = 'P0001';
      end if;
      v_due_at := now() + interval '7 days';

      update public.voice_problems
      set status = 'open', due_at = v_due_at, resolved_at = null, escalated_at = null
      where id = v_problem.id;

      insert into public.voice_problem_updates (problem_id, note, started, author_role)
      values (
        v_problem.id,
        format('Житель сообщил, что проблема не решена (%s). Возвращено в работу, новый срок: %s',
               v_ticket.code, to_char(v_due_at at time zone 'Asia/Almaty', 'DD.MM.YYYY')),
        false,
        'resident'
      );

      select name into v_topic from public.voice_topics where id = v_problem.topic_id;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_problem.direction_id, 'resident_reopened',
        format('Житель сообщил, что проблема «%s» не решена: возвращена в работу', v_topic),
        'voice_problem', v_problem.id,
        jsonb_build_object(
          'code', v_ticket.code,
          'resolved_at', v_problem.resolved_at,
          'resolution_note', v_problem.resolution_note,
          'due_at', v_due_at
        )
      );

    elsif v_details ->> 'entity_type' = 'waste_task' then
      select * into v_task from public.waste_tasks
      where id = (v_details ->> 'entity_id')::uuid
      for update;
      if not found or v_task.status <> 'done' then
        raise exception 'Нечего возвращать в работу' using errcode = 'P0001';
      end if;
      select * into v_site from public.waste_sites where id = v_task.site_id;

      -- The site may already have a newer task in work (one active task per
      -- site). Then the old one is not reopened: the answer is kept, staff see
      -- it in the log of the active task, the map status is not changed.
      select * into v_active from public.waste_tasks
      where site_id = v_task.site_id and status <> 'done' and id <> v_task.id
      order by created_at desc
      limit 1;

      if found then
        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        values (
          v_site.direction_id, 'resident_says_unsolved',
          format('Площадка %s: житель сообщил, что не убрано (%s). Уже есть задание в работе, старое не открывается',
                 v_site.code, v_ticket.code),
          'waste_task', v_active.id,
          jsonb_build_object('code', v_ticket.code, 'old_task_id', v_task.id, 'old_closed_at', v_task.closed_at)
        );
        v_active_stage := case when v_active.accepted_at is not null then 'in_progress' else 'assigned' end;
      else
        select coalesce((settings ->> 'carrier_deadline_hours')::numeric, 24) into v_hours
        from public.directions where id = v_site.direction_id;
        v_due_at := now() + make_interval(secs => v_hours * 3600);

        -- The same fields as when a staff member sends a task back.
        update public.waste_tasks
        set status = 'open', closed_at = null, after_photo_at = null,
            due_at = v_due_at, escalated_at = null
        where id = v_task.id;

        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        values (
          v_site.direction_id, 'resident_reopened',
          format('Площадка %s: житель сообщил, что не убрано. Задание возвращено в работу', v_site.code),
          'waste_task', v_task.id,
          jsonb_build_object('code', v_ticket.code, 'resolved_at', v_task.closed_at, 'due_at', v_due_at)
        );
      end if;
    else
      raise exception 'Нечего возвращать в работу' using errcode = 'P0001';
    end if;
  end if;

  if v_active_stage is not null then
    return jsonb_build_object('stage', v_active_stage);
  end if;

  select * into v_ticket from public.public_tickets where code = v_ticket.code;
  return jsonb_build_object('stage', public.ticket_details(v_ticket) ->> 'stage');
end;
$$;

create or replace function public.ticket_confirm_by_chat(p_code text, p_chat_id bigint, p_solved boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_result jsonb;
begin
  select t.* into v_ticket
  from public.public_tickets t
  join public.ticket_subscriptions s on s.code = t.code and s.chat_id = p_chat_id
  where t.code = public.ticket_normalize_code(p_code);
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;

  v_result := public.ticket_confirm(v_ticket.code, v_ticket.secret, p_solved);

  -- The bot answers this chat itself; no second message about the same change.
  -- The stage the notifier will compute for this ticket (it can differ from
  -- the answer when a waste site already had a newer task in work).
  select * into v_ticket from public.public_tickets where code = v_ticket.code;
  update public.ticket_subscriptions
  set last_stage = coalesce(public.ticket_details(v_ticket) ->> 'stage', v_result ->> 'stage')
  where code = v_ticket.code and chat_id = p_chat_id;

  return v_result;
end;
$$;

