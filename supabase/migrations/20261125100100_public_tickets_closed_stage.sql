-- Fix round for public tickets (see 20261125100000_public_tickets.sql):
--   1. A dismissed voice problem gets its own terminal stage `closed`
--      («Закрыто без работ»), not `resolved`: nothing was fixed. No question
--      «Решено?» for it. Stages: received, grouped, assigned, in_progress,
--      resolved, closed, reopened.
--   2. ticket_normalize_code also reads Latin H as Cyrillic Н (KH-0315).
--   3. ticket_issue locks per source, so concurrent calls for the same appeal
--      or report do not waste a number.
-- Grants are unchanged: create or replace keeps them.

create or replace function public.ticket_normalize_code(p text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text;
  v_match text[];
begin
  if p is null then
    return null;
  end if;
  v := regexp_replace(p, '\s', '', 'g');
  -- Lower to upper and Latin look-alikes to Cyrillic, without relying on locale.
  -- Latin H/h is the look-alike of Cyrillic Н (KH-0315 → КН-0315).
  v := translate(v, 'абкнabknh', 'АБКНАБКНН');
  v := translate(v, 'ABKNH', 'АБКНН');
  v_match := regexp_match(v, '^(АБ|КН)-?([0-9]{1,9})$');
  if v_match is null then
    return null;
  end if;
  return public.ticket_format_code(v_match[1], v_match[2]::bigint);
end;
$$;

create or replace function public.ticket_issue(p_territory text, p_kind text, p_ref_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text := public.ticket_prefix(p_territory);
  v_slug text;
  v_is_demo boolean;
  v_number integer;
  v_ticket public.public_tickets%rowtype;
begin
  if v_prefix is null then
    raise exception 'Неизвестная территория' using errcode = 'P0001';
  end if;

  if p_kind = 'voice_appeal' then
    select d.slug, a.is_demo into v_slug, v_is_demo
    from public.voice_appeals a
    join public.directions d on d.id = a.direction_id
    where a.id = p_ref_id;
  elsif p_kind = 'waste_report' then
    select d.slug, s.is_demo into v_slug, v_is_demo
    from public.waste_status_reports r
    join public.waste_sites s on s.id = r.site_id
    join public.directions d on d.id = s.direction_id
    where r.id = p_ref_id;
  else
    raise exception 'Неизвестный вид обращения' using errcode = 'P0001';
  end if;

  if v_slug is null or v_slug <> p_territory then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;

  -- Two calls for the same source wait for each other, so no number is wasted.
  perform pg_advisory_xact_lock(hashtext(p_kind || p_ref_id::text));

  select * into v_ticket from public.public_tickets where kind = p_kind and ref_id = p_ref_id;
  if found then
    return jsonb_build_object('code', v_ticket.code, 'secret', v_ticket.secret);
  end if;

  -- The row lock on the counter makes concurrent issues wait in line.
  insert into public.ticket_counters as c (territory, last)
  values (p_territory, 1)
  on conflict (territory) do update set last = c.last + 1
  returning last into v_number;

  insert into public.public_tickets (code, territory, kind, ref_id, is_demo)
  values (public.ticket_format_code(v_prefix, v_number), p_territory, p_kind, p_ref_id, coalesce(v_is_demo, false))
  on conflict (kind, ref_id) do nothing
  returning * into v_ticket;

  if not found then
    select * into v_ticket from public.public_tickets where kind = p_kind and ref_id = p_ref_id;
  end if;

  return jsonb_build_object('code', v_ticket.code, 'secret', v_ticket.secret);
end;
$$;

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
  if v_resolved_at is not null then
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
      and p_ticket.confirm_answer is null
      and v_resolved_at >= now() - interval '30 days',
    'updated_at', v_updated_at,
    'entity_type', v_entity_type,
    'entity_id', v_entity_id
  );
end;
$$;
