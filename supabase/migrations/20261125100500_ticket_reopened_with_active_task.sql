-- P2 residual fix: «Нет» on a waste ticket whose old task is done while the
-- site already has a newer active task (see 20261125100300). The old task stays
-- done and the map status is unchanged (controller ruling), but ticket_details
-- still said «Решено». Now:
--   ticket_details: when the ticket's answer is «Нет» (confirm_answer = false,
--   reopened_at set) and the waste task it points to is still done with a
--   closing time not later than the answer, it appends the step
--   {stage: 'reopened', at: reopened_at, note: 'Ваш ответ учтён. …'} and the
--   stage is 'reopened' (can_confirm false; the old task's due date is not
--   shown). A normal reopen clears the task's done state, and a later
--   «решено» has a newer closing time, so those paths are unchanged and get no
--   second 'reopened' step.
--   ticket_confirm: no separate active-task stage; it always returns the stage
--   ticket_details computes after the answer, so the answer, the status page,
--   the notifier and ticket_confirm_by_chat's last_stage agree.
-- Grants are unchanged: create or replace keeps them (service_role only).

create or replace function public.ticket_details(p_ticket public.public_tickets)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appeal public.voice_appeals%rowtype;
  v_problem public.voice_problems%rowtype;
  v_report public.waste_status_reports%rowtype;
  v_task public.waste_tasks%rowtype;
  v_received timestamptz;
  v_service text;
  v_due_at timestamptz;
  v_photo_after text;
  v_resolved_at timestamptz;
  v_entity_type text;
  v_entity_id uuid;
  -- Each raw step: stage, at, note, and ord for steps at the same moment.
  v_raw jsonb := '[]'::jsonb;
  v_steps jsonb;
  v_stage text;
  v_updated_at timestamptz;
  -- «Нет» kept while the task stays done (the site had a newer task in work).
  v_unsolved boolean := false;
begin
  if p_ticket.kind = 'voice_appeal' then
    select * into v_appeal from public.voice_appeals where id = p_ticket.ref_id;
    if not found then
      return null;
    end if;
    v_received := v_appeal.created_at;
    v_raw := v_raw || jsonb_build_object('stage', 'received', 'at', v_received, 'ord', 1);

    if v_appeal.problem_id is not null then
      select * into v_problem from public.voice_problems where id = v_appeal.problem_id;
      v_entity_type := 'voice_problem';
      v_entity_id := v_problem.id;
      v_due_at := v_problem.due_at;
      select name into v_service from public.voice_services where id = v_problem.service_id;

      v_raw := v_raw || jsonb_build_object('stage', 'grouped', 'at', greatest(v_received, v_problem.created_at), 'ord', 2);
      if v_problem.service_id is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'assigned', 'at', greatest(v_received, v_problem.created_at), 'ord', 3);
      end if;
      if v_problem.in_progress_at is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'in_progress', 'at', greatest(v_received, v_problem.in_progress_at), 'ord', 4);
      end if;
      -- What the service or akimat wrote. Leader instructions are internal.
      v_raw := v_raw || coalesce((
        select jsonb_agg(jsonb_build_object('stage', 'in_progress', 'at', u.created_at, 'note', u.note, 'ord', 5))
        from public.voice_problem_updates u
        where u.problem_id = v_problem.id
          and u.author_role in ('service', 'akimat')
          and u.note is not null
          and u.note not like 'Поручение руководства:%'
          and u.created_at >= v_received
      ), '[]'::jsonb);

      if v_problem.status = 'resolved' then
        v_resolved_at := v_problem.resolved_at;
        v_raw := v_raw || jsonb_build_object(
          'stage', 'resolved', 'at', v_problem.resolved_at, 'note', v_problem.resolution_note, 'ord', 6);
      elsif v_problem.status = 'dismissed' then
        -- Closed after a check without works; the reason stays with staff.
        v_raw := v_raw || jsonb_build_object(
          'stage', 'closed', 'at', v_problem.dismissed_at,
          'note', 'Закрыто после проверки: работы не требуются', 'ord', 6);
      end if;
    end if;

  elsif p_ticket.kind = 'waste_report' then
    select * into v_report from public.waste_status_reports where id = p_ticket.ref_id;
    if not found then
      return null;
    end if;
    v_received := v_report.created_at;
    v_raw := v_raw || jsonb_build_object('stage', 'received', 'at', v_received, 'ord', 1);

    -- The task the report went into: the one that was open at that moment,
    -- or the one the report created.
    select * into v_task
    from public.waste_tasks t
    where t.site_id = v_report.site_id
      and t.created_at <= v_report.created_at
      and (t.closed_at is null or t.closed_at >= v_report.created_at)
    order by t.created_at desc
    limit 1;

    if found then
      v_entity_type := 'waste_task';
      v_entity_id := v_task.id;
      v_due_at := v_task.due_at;
      -- No company name on a public page.
      v_service := 'Перевозчик';

      if v_task.created_at < v_report.created_at then
        v_raw := v_raw || jsonb_build_object('stage', 'grouped', 'at', v_received, 'ord', 2);
      end if;
      v_raw := v_raw || jsonb_build_object('stage', 'assigned', 'at', greatest(v_received, v_task.created_at), 'ord', 3);
      if v_task.accepted_at is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'in_progress', 'at', greatest(v_received, v_task.accepted_at), 'ord', 4);
      end if;
      if v_task.after_photo_at is not null then
        v_raw := v_raw || jsonb_build_object(
          'stage', 'in_progress', 'at', greatest(v_received, v_task.after_photo_at),
          'note', 'Фото после уборки получено, идёт проверка', 'ord', 5);
      end if;
      if v_task.status = 'done' then
        v_resolved_at := v_task.closed_at;
        v_photo_after := v_task.after_photo_url;
        v_raw := v_raw || jsonb_build_object('stage', 'resolved', 'at', v_task.closed_at, 'ord', 6);
      end if;
    end if;
  else
    return null;
  end if;

  -- Earlier «решено» that a resident answered «Нет» to, from the log.
  if v_entity_id is not null then
    v_raw := v_raw || coalesce((
      select jsonb_agg(x.step)
      from (
        select jsonb_build_object(
          'stage', 'resolved', 'at', l.details -> 'resolved_at',
          'note', l.details -> 'resolution_note', 'ord', 6) as step
        from public.automation_log l
        where l.entity_id = v_entity_id and l.entity_type = v_entity_type and l.rule = 'resident_reopened'
          and l.details ->> 'resolved_at' is not null
          and (l.details ->> 'resolved_at')::timestamptz >= v_received
        union all
        select jsonb_build_object(
          'stage', 'reopened', 'at', l.created_at,
          'note', 'Житель сообщил, что не решено. Возвращено в работу', 'ord', 7)
        from public.automation_log l
        where l.entity_id = v_entity_id and l.entity_type = v_entity_type and l.rule = 'resident_reopened'
          and l.created_at >= v_received
      ) x
    ), '[]'::jsonb);
  end if;

  -- «Нет» to a done waste task while the site already had a newer task in work:
  -- the old task is not reopened, so show the answer here. Only if the closing
  -- is not later than the answer (a later «решено» wins). A normal reopen
  -- clears the done state and logs 'resident_reopened' for this code, so it
  -- never gets this second 'reopened' step.
  if v_entity_type = 'waste_task' and v_resolved_at is not null
     and p_ticket.confirm_answer = false and p_ticket.reopened_at is not null
     and v_resolved_at <= p_ticket.reopened_at
     and not exists (
       select 1 from public.automation_log l
       where l.entity_id = v_entity_id and l.entity_type = 'waste_task'
         and l.rule = 'resident_reopened' and l.details ->> 'code' = p_ticket.code
     ) then
    v_unsolved := true;
    v_due_at := null; -- the old task's deadline no longer applies
    v_raw := v_raw || jsonb_build_object(
      'stage', 'reopened', 'at', p_ticket.reopened_at,
      'note', 'Ваш ответ учтён. На площадке уже есть новое задание в работе.', 'ord', 7);
  end if;

  select
    jsonb_agg(
      jsonb_build_object('stage', e ->> 'stage', 'at', e -> 'at', 'note', coalesce(e -> 'note', 'null'::jsonb))
      order by (e ->> 'at')::timestamptz, (e ->> 'ord')::integer
    ),
    max((e ->> 'at')::timestamptz)
  into v_steps, v_updated_at
  from jsonb_array_elements(v_raw) e
  where e ->> 'at' is not null;

  select e ->> 'stage' into v_stage
  from jsonb_array_elements(v_raw) e
  where e ->> 'at' is not null
  order by (e ->> 'at')::timestamptz desc, (e ->> 'ord')::integer desc
  limit 1;

  -- The source of truth wins over the history if they ever disagree.
  if v_unsolved then
    v_stage := 'reopened';
  elsif v_resolved_at is not null then
    v_stage := 'resolved';
  elsif v_problem.status = 'dismissed' then
    v_stage := 'closed';
  elsif v_stage in ('resolved', 'closed') then
    v_stage := 'in_progress';
  end if;

  return jsonb_build_object(
    'stage', v_stage,
    'steps', coalesce(v_steps, '[]'::jsonb),
    'service', v_service,
    'due_at', v_due_at,
    'photo_after', v_photo_after,
    'can_confirm', v_resolved_at is not null
      and not v_unsolved
      and p_ticket.confirm_answer is null
      and v_resolved_at >= now() - interval '30 days',
    'updated_at', v_updated_at,
    'entity_type', v_entity_type,
    'entity_id', v_entity_id
  );
end;
$$;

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

  -- The stage the status page and the notifier compute: one answer everywhere.
  select * into v_ticket from public.public_tickets where code = v_ticket.code;
  return jsonb_build_object('stage', public.ticket_details(v_ticket) ->> 'stage');
end;
$$;
