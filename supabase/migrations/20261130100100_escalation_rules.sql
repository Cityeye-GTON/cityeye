-- P7, task 2: overdue messages climb the configured levels and stop at the ceiling.
--
-- waste_run_rules / voice_run_rules: for every open overdue task (Қонаев) or
-- open overdue problem (Абай) and every level whose time has come, one row in
-- escalation_steps per (entity, cycle, level) — on conflict do nothing, so two
-- runs never send a level twice — then a message to that level's chats only
-- (never for demo rows), and a line in automation_log with the level's name.
-- No level above the last enabled one is ever used. A level counts only for
-- work whose due_at + delay_hours is not earlier than the level's enabled_at.
-- notification_events is written for level 1 only, as before.
--
-- A new cycle (escalation_cycle + 1, escalated_at = null, chain from level 1):
--   waste_review_task       photo rejected        (from 20261105140000_telegram_invites.sql)
--   waste_decide_extension  extension approved    (from 20261129100000_demo_never_to_telegram.sql)
--   ticket_confirm          resident says «нет»   (from 20261125100500_ticket_reopened_with_active_task.sql)
-- ticket_confirm_by_chat only calls ticket_confirm, so it is not redefined.
--
-- Also (follow-ups from task 1):
--   escalation_update_levels  switching a level off without a name keeps its name
--                             (from 20261130100000_escalation_levels.sql)
--   telegram_accept_invite    log text without the word «эскалация»
--                             (from 20261130100000_escalation_levels.sql)
--
-- Every function is a copy of its newest definition with only these changes.
-- create or replace keeps the existing grants; they are restated below.
-- waste_review_task keeps its anon/authenticated grant: the review route calls
-- it as the signed-in user and the function checks the role itself.

---------------------------------------------------------------- levels due

-- The levels whose time has come for something due at p_due_at: enabled, not
-- above the ceiling (the last enabled level with every level below it on),
-- delay passed, and the level was already on when the delay ran out, so a
-- level switched on today does not pick up old overdue work.
create or replace function public.escalation_due_levels(p_direction_id uuid, p_due_at timestamptz)
returns setof public.escalation_levels
language sql
stable
security definer
set search_path = public
as $$
  select l.*
  from public.escalation_levels l
  where l.direction_id = p_direction_id
    and l.enabled
    and not exists (
      select 1 from generate_series(1, l.level - 1) g(level)
      where not exists (
        select 1 from public.escalation_levels b
        where b.direction_id = p_direction_id and b.level = g.level and b.enabled
      )
    )
    and p_due_at + make_interval(hours => l.delay_hours) <= now()
    and p_due_at + make_interval(hours => l.delay_hours) >= l.enabled_at
  order by l.level;
$$;

------------------------------------------------------------------ waste

-- As in 20261129100000_demo_never_to_telegram.sql. The overdue part now climbs
-- the levels: one step per (task, cycle, level), sent to that level's chats
-- only. Only open tasks: a task waiting for photo review is not chased.
-- escalated = number of steps taken in this run.
create or replace function public.waste_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row record;
  v_level public.escalation_levels%rowtype;
  v_step bigint;
  v_sent integer;
  v_hours integer;
  v_stale integer := 0;
  v_escalated integer := 0;
begin
  for v_row in
    select s.id, s.code, s.direction_id, s.status_at,
           coalesce((d.settings ->> 'status_stale_hours')::numeric, 24) as stale_hours
    from public.waste_sites s
    join public.directions d on d.id = s.direction_id
    where s.is_active
      and s.status_at is not null
      and s.stale_logged_at is null
      and s.status_at < now() - make_interval(secs => coalesce((d.settings ->> 'status_stale_hours')::numeric, 24) * 3600)
    for update of s
  loop
    update public.waste_sites set stale_logged_at = now() where id = v_row.id;
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id,
      'status_stale',
      format('Площадка %s: статус устарел', v_row.code),
      'waste_site',
      v_row.id,
      jsonb_build_object('status_at', v_row.status_at, 'stale_hours', v_row.stale_hours)
    );
    v_stale := v_stale + 1;
  end loop;

  for v_row in
    select t.id, t.due_at, t.escalation_cycle, s.id as site_id, s.code, s.address, s.direction_id, s.is_demo
    from public.waste_tasks t
    join public.waste_sites s on s.id = t.site_id
    where t.status = 'open' and t.due_at < now()
      and exists (
        select 1 from public.escalation_due_levels(s.direction_id, t.due_at) l
        where not exists (
          select 1 from public.escalation_steps e
          where e.entity_type = 'waste_task' and e.entity_id = t.id
            and e.cycle = t.escalation_cycle and e.level = l.level
        )
      )
    for update of t skip locked
  loop
    for v_level in select * from public.escalation_due_levels(v_row.direction_id, v_row.due_at) loop
      v_step := null;
      insert into public.escalation_steps (entity_type, entity_id, direction_id, cycle, level)
      values ('waste_task', v_row.id, v_row.direction_id, v_row.escalation_cycle, v_level.level)
      on conflict (entity_type, entity_id, cycle, level) do nothing
      returning id into v_step;
      continue when v_step is null;

      -- escalated_at = when the first level of this cycle went out.
      update public.waste_tasks set escalated_at = now() where id = v_row.id and escalated_at is null;

      if v_level.level = 1 then
        insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
        values (
          'waste.task_escalated',
          'government',
          format('Просрочен вывоз: площадка %s', v_row.code),
          format('Срок вывоза по адресу %s истёк. Нужно вмешательство ответственного в акимате.', v_row.address),
          jsonb_build_object('task_id', v_row.id, 'site_id', v_row.site_id, 'direction_id', v_row.direction_id)
        );
      end if;

      v_hours := greatest(0, floor(extract(epoch from now() - v_row.due_at) / 3600))::integer;
      insert into public.telegram_outbox (chat_id, body)
      select c.chat_id,
        case
          when ses.lang = 'kk' then format('Алаң %s, %s: шығару мерзімі %s сағ бұрын өтті.', v_row.code, v_row.address, v_hours)
          else format('Площадка %s, %s: срок вывоза истёк %s ч назад.', v_row.code, v_row.address, v_hours)
        end
      from public.telegram_escalation_chats c
      left join public.telegram_sessions ses on ses.chat_id = c.chat_id
      where c.direction_id = v_row.direction_id and c.level = v_level.level
        and not v_row.is_demo;
      get diagnostics v_sent = row_count;
      update public.escalation_steps set recipients = v_sent where id = v_step;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_row.direction_id,
        'task_overdue_escalates',
        format('Площадка %s: срок прошёл, сообщено: %s', v_row.code, v_level.name),
        'waste_task',
        v_row.id,
        jsonb_build_object(
          'due_at', v_row.due_at, 'telegram', v_sent > 0,
          'level', v_level.level, 'level_name', v_level.name,
          'cycle', v_row.escalation_cycle, 'recipients', v_sent
        )
      );
      v_escalated := v_escalated + 1;
    end loop;
  end loop;

  return jsonb_build_object('stale', v_stale, 'escalated', v_escalated);
end;
$function$;

------------------------------------------------------------------ voice

-- As in 20261129100000_demo_never_to_telegram.sql, with the same climb as
-- waste_run_rules. Only open problems: resolved or dismissed ones stop.
create or replace function public.voice_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row record;
  v_level public.escalation_levels%rowtype;
  v_step bigint;
  v_sent integer;
  v_days integer;
  v_escalated integer := 0;
begin
  for v_row in
    select p.id, p.direction_id, p.due_at, p.is_demo, p.escalation_cycle,
           t.name as topic, coalesce(t.name_kk, t.name) as topic_kk,
           s.name as service, coalesce(s.name_kk, s.name) as service_kk
    from public.voice_problems p
    join public.voice_topics t on t.id = p.topic_id
    join public.voice_services s on s.id = p.service_id
    where p.status = 'open' and p.due_at < now()
      and exists (
        select 1 from public.escalation_due_levels(p.direction_id, p.due_at) l
        where not exists (
          select 1 from public.escalation_steps e
          where e.entity_type = 'voice_problem' and e.entity_id = p.id
            and e.cycle = p.escalation_cycle and e.level = l.level
        )
      )
    for update of p skip locked
  loop
    for v_level in select * from public.escalation_due_levels(v_row.direction_id, v_row.due_at) loop
      v_step := null;
      insert into public.escalation_steps (entity_type, entity_id, direction_id, cycle, level)
      values ('voice_problem', v_row.id, v_row.direction_id, v_row.escalation_cycle, v_level.level)
      on conflict (entity_type, entity_id, cycle, level) do nothing
      returning id into v_step;
      continue when v_step is null;

      update public.voice_problems set escalated_at = now() where id = v_row.id and escalated_at is null;

      if v_level.level = 1 then
        insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
        values (
          'voice.problem_escalated', 'government',
          format('Просрочена системная проблема: %s', v_row.topic),
          format('Срок истёк. Ответственный: %s.', v_row.service),
          jsonb_build_object('problem_id', v_row.id, 'direction_id', v_row.direction_id)
        );
      end if;

      v_days := greatest(0, floor(extract(epoch from now() - v_row.due_at) / 86400))::integer;
      insert into public.telegram_outbox (chat_id, body)
      select c.chat_id,
        case
          when ses.lang = 'kk' then format('«%s» мәселесі, жауапты %s: мерзімі %s күн бұрын өтті.', v_row.topic_kk, v_row.service_kk, v_days)
          else format('Проблема «%s», ответственный %s: срок истёк %s дн. назад.', v_row.topic, v_row.service, v_days)
        end
      from public.telegram_escalation_chats c
      left join public.telegram_sessions ses on ses.chat_id = c.chat_id
      where c.direction_id = v_row.direction_id and c.level = v_level.level
        and not v_row.is_demo;
      get diagnostics v_sent = row_count;
      update public.escalation_steps set recipients = v_sent where id = v_step;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_row.direction_id, 'problem_overdue_escalates',
        format('Системная проблема «%s»: срок прошёл, сообщено: %s', v_row.topic, v_level.name),
        'voice_problem', v_row.id,
        jsonb_build_object(
          'due_at', v_row.due_at, 'telegram', v_sent > 0,
          'level', v_level.level, 'level_name', v_level.name,
          'cycle', v_row.escalation_cycle, 'recipients', v_sent
        )
      );
      v_escalated := v_escalated + 1;
    end loop;
  end loop;

  return jsonb_build_object('escalated', v_escalated);
end;
$function$;

--------------------------------------------------------- new cycle

-- As in 20261105140000_telegram_invites.sql; a rejected photo starts a new cycle.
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
      after_photo_at = case when p_approve then after_photo_at end,
      -- A rejected photo starts the overdue messages over from level 1.
      escalated_at = case when p_approve then escalated_at end,
      escalation_cycle = escalation_cycle + case when p_approve then 0 else 1 end
  where id = p_task_id;

  if p_approve then
    perform public.waste_apply_status(v_task.site_id, 'clean', v_task.after_photo_url, v_role);
  else
    perform public.waste_notify_carriers(
      p_task_id, v_site, v_task.due_at, v_task.before_photo_url, 'Задание возвращено в работу'
    );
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

-- As in 20261129100000_demo_never_to_telegram.sql; an approved extension starts a new cycle.
create or replace function public.waste_decide_extension(p_request_id uuid, p_approve boolean, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_request public.waste_extension_requests%rowtype;
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
  v_zone text;
  v_due timestamptz;
begin
  select * into v_request from public.waste_extension_requests where id = p_request_id for update;
  if not found then
    raise exception 'Просьба не найдена' using errcode = 'P0002';
  end if;
  select * into v_task from public.waste_tasks where id = v_request.task_id for update;
  select * into v_site from public.waste_sites where id = v_task.site_id;

  if not exists (
    select 1 from public.direction_members
    where direction_id = v_site.direction_id and user_id = p_user_id and role in ('akimat', 'inspector')
  ) then
    raise exception 'Решение о продлении принимает сотрудник' using errcode = '42501';
  end if;
  if v_request.status <> 'pending' then
    return jsonb_build_object('decided', false, 'status', v_request.status);
  end if;

  v_due := v_task.due_at;
  if p_approve and v_task.status = 'open' then
    v_due := v_task.due_at + make_interval(hours => v_request.hours);
    -- A new deadline starts the overdue messages over from level 1.
    update public.waste_tasks
    set due_at = v_due, reminded_at = null,
        escalated_at = null, escalation_cycle = escalation_cycle + 1
    where id = v_task.id;
  end if;

  update public.waste_extension_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = p_user_id,
      decided_at = now()
  where id = p_request_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id, false, 'extension_decided',
    case when p_approve
      then format('Площадка %s: срок продлён на %s ч', v_site.code, v_request.hours)
      else format('Площадка %s: в продлении срока отказано', v_site.code)
    end,
    'waste_task', v_task.id,
    jsonb_build_object('request_id', p_request_id, 'approved', p_approve, 'actor_user_id', p_user_id, 'due_at', v_due)
  );

  select coalesce(settings ->> 'time_zone', 'Asia/Almaty') into v_zone
  from public.directions where id = v_site.direction_id;

  insert into public.telegram_outbox (chat_id, body)
  select c.chat_id,
    case
      when p_approve and s.lang = 'kk' then format(E'Мерзім ұзартылды: %s дейін.\nАлаң %s, %s', to_char(v_due at time zone v_zone, 'DD.MM HH24:MI'), v_site.code, v_site.address)
      when p_approve then format(E'Срок продлён: до %s.\nПлощадка %s, %s', to_char(v_due at time zone v_zone, 'DD.MM HH24:MI'), v_site.code, v_site.address)
      when s.lang = 'kk' then format(E'Мерзімді ұзартудан бас тартылды.\nАлаң %s, %s', v_site.code, v_site.address)
      else format(E'В продлении срока отказано.\nПлощадка %s, %s', v_site.code, v_site.address)
    end
  from public.telegram_user_chats c
  left join public.telegram_sessions s on s.chat_id = c.chat_id
  where c.user_id = v_request.requested_by
    and not v_site.is_demo;

  return jsonb_build_object('decided', true, 'approved', p_approve, 'due_at', v_due);
end;
$function$;

-- As in 20261125100500_ticket_reopened_with_active_task.sql; reopening starts a new cycle.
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
      set status = 'open', due_at = v_due_at, resolved_at = null, escalated_at = null,
          escalation_cycle = escalation_cycle + 1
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
            due_at = v_due_at, escalated_at = null,
            escalation_cycle = escalation_cycle + 1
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

-------------------------------------------------- task 1 follow-ups

-- As in 20261130100000_escalation_levels.sql.
-- p_levels: [{level, name, delay_hours, enabled}, …]; levels not listed stay as
-- they are. Level 1 stays on; a level can be on only if the one below is on.
-- enabled_at moves only when a level goes from off to on, so old overdue tasks
-- do not reach a newly enabled level.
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

-- As in 20261105140000_telegram_invites.sql; an escalation chat joins the
-- invite's level and no longer replaces the chat already there.
create or replace function public.telegram_accept_invite(p_token text, p_chat_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.telegram_invites%rowtype;
  v_direction public.directions%rowtype;
begin
  select * into v_invite from public.telegram_invites where token = p_token for update;
  if not found or v_invite.used_at is not null or v_invite.expires_at < now() then
    return jsonb_build_object('accepted', false);
  end if;

  if v_invite.purpose = 'carrier' then
    insert into public.telegram_carrier_chats (direction_id, chat_id)
    values (v_invite.direction_id, p_chat_id)
    on conflict do nothing;
  else
    insert into public.telegram_escalation_chats (direction_id, level, chat_id)
    values (v_invite.direction_id, coalesce(v_invite.level, 1), p_chat_id)
    on conflict do nothing;
  end if;

  update public.telegram_invites set used_at = now() where token = p_token;
  select * into v_direction from public.directions where id = v_invite.direction_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_invite.direction_id, false, 'telegram_connected',
    case
      when v_invite.purpose = 'carrier' then 'К боту подключён перевозчик'
      else 'К боту подключён получатель сообщений о просрочке'
    end,
    jsonb_build_object('purpose', v_invite.purpose, 'level', v_invite.level)
  );

  return jsonb_build_object(
    'accepted', true,
    'purpose', v_invite.purpose,
    'level', v_invite.level,
    'direction', v_direction.name,
    'region', v_direction.region
  );
end;
$$;

------------------------------------------------------------------ grants

revoke all on function public.escalation_due_levels(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.waste_run_rules() from public, anon, authenticated;
revoke all on function public.voice_run_rules() from public, anon, authenticated;
revoke all on function public.waste_decide_extension(uuid, boolean, uuid) from public, anon, authenticated;
revoke all on function public.ticket_confirm(text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.escalation_update_levels(text, jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public.telegram_accept_invite(text, bigint) from public, anon, authenticated;
revoke all on function public.waste_review_task(uuid, boolean, text, text) from public;
grant execute on function public.escalation_due_levels(uuid, timestamptz) to service_role;
grant execute on function public.waste_run_rules() to service_role;
grant execute on function public.voice_run_rules() to service_role;
grant execute on function public.waste_decide_extension(uuid, boolean, uuid) to service_role;
grant execute on function public.ticket_confirm(text, uuid, boolean) to service_role;
grant execute on function public.escalation_update_levels(text, jsonb, text, boolean) to service_role;
grant execute on function public.telegram_accept_invite(text, bigint) to service_role;
grant execute on function public.waste_review_task(uuid, boolean, text, text) to anon, authenticated, service_role;
