-- P2 «Житель видит результат»: a short public number for every resident
-- appeal («Голос района») and every resident report of a waste site.
--
--   ticket_issue   — gives the next number of the territory (АБ-0001, КН-0001)
--                    and a secret for the link with details;
--   ticket_status  — steps with dates, service, due date, photo after; without
--                    the secret only the stage and the date of the last change;
--   ticket_confirm — «Решено? Да / Нет», once, after «решено»; «Нет» returns the
--                    problem or the task to work and writes to the log.
--
-- Nothing personal leaves these functions: no appeal text, no resident
-- address, no chat ids, no names or phones. A wrong secret looks exactly like
-- an unknown number. Only service_role (the site's /api/public routes) calls
-- them.

create table if not exists public.ticket_counters (
  territory text primary key,
  last integer not null default 0
);

create table if not exists public.public_tickets (
  code text primary key,
  secret uuid not null default gen_random_uuid(),
  territory text not null,
  kind text not null check (kind in ('voice_appeal', 'waste_report')),
  ref_id uuid not null,
  -- Demo tickets: no Telegram subscriptions (later tasks).
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirm_answer boolean,
  reopened_at timestamptz,
  unique (kind, ref_id)
);

alter table public.ticket_counters enable row level security;
alter table public.public_tickets enable row level security;
revoke all on public.ticket_counters from anon, authenticated;
revoke all on public.public_tickets from anon, authenticated;

create index if not exists automation_log_entity_rule_idx
  on public.automation_log (entity_id, rule);

-- Territory → letters of the number.
create or replace function public.ticket_prefix(p_territory text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_territory
    when 'voice-abai' then 'АБ'
    when 'waste-konaev' then 'КН'
  end
$$;

create or replace function public.ticket_format_code(p_prefix text, p_number bigint)
returns text
language sql
immutable
set search_path = public
as $$
  select p_prefix || '-' || case when p_number < 10000 then lpad(p_number::text, 4, '0') else p_number::text end
$$;

-- What a resident types → the canonical number, or null.
-- Accepts Cyrillic or Latin letters (AB, KN), any case, with or without dash.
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
  v := translate(v, 'абкнabkn', 'АБКНАБКН');
  v := translate(v, 'ABKN', 'АБКН');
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

-- Everything known about a ticket, for the functions below. Internal:
-- {stage, steps, service, due_at, photo_after, can_confirm, updated_at,
--  entity_type, entity_id}.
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
          'stage', 'resolved', 'at', v_problem.dismissed_at,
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
  elsif v_stage = 'resolved' and v_problem.status is distinct from 'dismissed' then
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

create or replace function public.ticket_status(p_code text, p_secret uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_details jsonb;
begin
  select * into v_ticket from public.public_tickets where code = public.ticket_normalize_code(p_code);
  if not found then
    return null;
  end if;
  if p_secret is not null and p_secret <> v_ticket.secret then
    return null;
  end if;

  v_details := public.ticket_details(v_ticket);
  if v_details is null then
    return null;
  end if;

  if p_secret is null then
    return jsonb_build_object(
      'code', v_ticket.code,
      'stage', v_details ->> 'stage',
      'updated_at', v_details -> 'updated_at'
    );
  end if;

  return jsonb_build_object(
    'code', v_ticket.code,
    'kind', v_ticket.kind,
    'stage', v_details ->> 'stage',
    'steps', v_details -> 'steps',
    'service', v_details -> 'service',
    'due_at', v_details -> 'due_at',
    'photo_after', v_details -> 'photo_after',
    'can_confirm', v_details -> 'can_confirm'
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
    else
      raise exception 'Нечего возвращать в работу' using errcode = 'P0001';
    end if;
  end if;

  select * into v_ticket from public.public_tickets where code = v_ticket.code;
  return jsonb_build_object('stage', public.ticket_details(v_ticket) ->> 'stage');
end;
$$;

revoke all on function public.ticket_prefix(text) from public, anon, authenticated;
revoke all on function public.ticket_format_code(text, bigint) from public, anon, authenticated;
revoke all on function public.ticket_normalize_code(text) from public, anon, authenticated;
revoke all on function public.ticket_issue(text, text, uuid) from public, anon, authenticated;
revoke all on function public.ticket_details(public.public_tickets) from public, anon, authenticated;
revoke all on function public.ticket_status(text, uuid) from public, anon, authenticated;
revoke all on function public.ticket_confirm(text, uuid, boolean) from public, anon, authenticated;

grant execute on function public.ticket_prefix(text) to service_role;
grant execute on function public.ticket_format_code(text, bigint) to service_role;
grant execute on function public.ticket_normalize_code(text) to service_role;
grant execute on function public.ticket_issue(text, text, uuid) to service_role;
grant execute on function public.ticket_details(public.public_tickets) to service_role;
grant execute on function public.ticket_status(text, uuid) to service_role;
grant execute on function public.ticket_confirm(text, uuid, boolean) to service_role;
