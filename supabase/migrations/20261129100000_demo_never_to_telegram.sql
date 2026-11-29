-- P11, task 1: demo data never goes to Telegram.
--
-- Every function that queues a message in telegram_outbox now skips demo
-- sites, demo tasks (their site is demo), demo appeals and demo problems
-- (is_demo = true). Only the queueing is skipped: tasks are still created,
-- escalated, reminded and closed in the database, so the screens stay alive.
-- Digests and forecasts count only real rows; a pilot with nothing real in it
-- gets no digest at all, so demo data alone never sends a summary.
--
-- Each function below is the live definition (pg_get_functiondef on
-- 2026-11-29) with only the demo condition added. create or replace keeps the
-- triggers; the grants are restated as in the earlier migrations.
--
-- Already compliant, left as they are:
--   ticket_notify_changes      (loops only over not t.is_demo)
--   waste_leader_instruction   (where not v_site.is_demo)
--   voice_leader_instruction   (and not v_problem.is_demo)

------------------------------------------------------------------ waste

create or replace function public.waste_notify_carriers(
  p_task_id uuid, p_site public.waste_sites, p_due_at timestamptz, p_photo_url text, p_headline text
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_zone text;
  v_notified integer;
begin
  -- Demo sites: the task exists, but no carrier hears about it.
  if p_site.is_demo then
    return;
  end if;

  select coalesce(settings ->> 'time_zone', 'Asia/Almaty') into v_zone
  from public.directions where id = p_site.direction_id;

  insert into public.telegram_outbox (chat_id, body, photo_url, reply_markup)
  select
    c.chat_id,
    format(
      E'%s\nПлощадка %s, %s\nСрок: %s',
      p_headline, p_site.code, p_site.address,
      to_char(p_due_at at time zone v_zone, 'DD.MM HH24:MI')
    ),
    p_photo_url,
    public.waste_task_keyboard(p_task_id, s.lang, p_site.lat, p_site.lng)
  from public.telegram_carrier_chats c
  left join public.telegram_sessions s on s.chat_id = c.chat_id
  where c.direction_id = p_site.direction_id;

  get diagnostics v_notified = row_count;

  if v_notified > 0 then
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      p_site.direction_id, 'task_notifies_carrier',
      format('Площадка %s: перевозчик получил сообщение в Telegram', p_site.code),
      'waste_task', p_task_id, jsonb_build_object('recipients', v_notified)
    );
  end if;
end;
$function$;

create or replace function public.waste_apply_status(p_site_id uuid, p_status text, p_photo_url text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_report_id uuid;
  v_site public.waste_sites%rowtype;
  v_notified integer;
begin
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url)
  values (p_site_id, p_status, p_role, p_photo_url)
  returning id into v_report_id;

  update public.waste_sites
  set current_status = p_status,
      status_at = now(),
      status_photo_url = p_photo_url,
      stale_logged_at = null
  where id = p_site_id
  returning * into v_site;

  if p_status = 'clean' then
    with notified as (
      delete from public.telegram_watchers where site_id = p_site_id returning chat_id
    )
    insert into public.telegram_outbox (chat_id, body, photo_url)
    select
      n.chat_id,
      case
        when s.lang = 'kk' then format('%s мекенжайындағы алаң тазаланды. Хабарлағаныңызға рахмет!', v_site.address)
        else format('Площадку по адресу %s убрали. Спасибо, что сообщили!', v_site.address)
      end,
      p_photo_url
    from notified n
    left join public.telegram_sessions s on s.chat_id = n.chat_id
    where not v_site.is_demo;

    get diagnostics v_notified = row_count;

    if v_notified > 0 then
      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_site.direction_id,
        'site_cleaned_notifies',
        format('Площадка %s убрана: жителям отправлено фото «после»', v_site.code),
        'waste_site',
        p_site_id,
        jsonb_build_object('recipients', v_notified)
      );
    end if;
  end if;

  return v_report_id;
end;
$function$;

create or replace function public.waste_assign_task(
  p_task_id uuid, p_assignee_id uuid, p_actor_role text, p_actor_user_id uuid, p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
  v_zone text;
  v_due text;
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
      assigned_at = case when p_assignee_id is null then null else now() end,
      accepted_at = null,
      reminded_at = null
  where id = p_task_id;

  if p_assignee_id is not null and not v_site.is_demo then
    select coalesce(settings ->> 'time_zone', 'Asia/Almaty') into v_zone
    from public.directions where id = v_site.direction_id;
    v_due := to_char(v_task.due_at at time zone v_zone, 'DD.MM HH24:MI');

    insert into public.telegram_outbox (chat_id, body, photo_url, reply_markup)
    select
      c.chat_id,
      case
        when s.lang = 'kk' then format(E'Сізге тапсырма тағайындалды.\nАлаң %s, %s\nМерзімі: %s', v_site.code, v_site.address, v_due)
        else format(E'Вам назначено задание.\nПлощадка %s, %s\nСрок: %s', v_site.code, v_site.address, v_due)
      end,
      v_task.before_photo_url,
      public.waste_task_keyboard(p_task_id, s.lang, v_site.lat, v_site.lng)
    from public.telegram_user_chats c
    left join public.telegram_sessions s on s.chat_id = c.chat_id
    where c.user_id = p_assignee_id;
  end if;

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
$function$;

create or replace function public.waste_request_extension(p_task_id uuid, p_user_id uuid, p_hours integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
  v_zone text;
  v_request_id uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  select * into v_task from public.waste_tasks where id = p_task_id for update;
  if not found then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  select * into v_site from public.waste_sites where id = v_task.site_id;

  if not exists (
    select 1 from public.direction_members
    where direction_id = v_site.direction_id and user_id = p_user_id and role = 'carrier'
  ) then
    raise exception 'Просить продление может перевозчик этого направления' using errcode = '42501';
  end if;
  if v_task.status <> 'open' then
    raise exception 'Задание уже не открыто' using errcode = 'P0001';
  end if;
  if v_task.assignee_id is not null and v_task.assignee_id <> p_user_id then
    raise exception 'Это задание назначено другому перевозчику' using errcode = '42501';
  end if;
  if p_hours not between 1 and 72 then
    raise exception 'Продлить можно на 1–72 часа' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Напишите причину' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.waste_extension_requests where task_id = p_task_id and status = 'pending') then
    raise exception 'Просьба о продлении уже ждёт решения' using errcode = 'P0001';
  end if;

  insert into public.waste_extension_requests (task_id, requested_by, hours, reason)
  values (p_task_id, p_user_id, p_hours, v_reason)
  returning id into v_request_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id, false, 'extension_requested',
    format('Площадка %s: перевозчик просит продлить срок на %s ч', v_site.code, p_hours),
    'waste_task', p_task_id,
    jsonb_build_object('request_id', v_request_id, 'hours', p_hours, 'reason', v_reason, 'user_id', p_user_id)
  );

  select coalesce(settings ->> 'time_zone', 'Asia/Almaty') into v_zone
  from public.directions where id = v_site.direction_id;

  insert into public.telegram_outbox (chat_id, body, reply_markup)
  select
    r.chat_id,
    case when s.lang = 'kk' then format(
      E'Тасымалдаушы мерзімді %s сағатқа ұзартуды сұрайды.\nАлаң %s, %s\nҚазіргі мерзім: %s\nСебебі: %s',
      p_hours, v_site.code, v_site.address, to_char(v_task.due_at at time zone v_zone, 'DD.MM HH24:MI'), v_reason)
    else format(
      E'Перевозчик просит продлить срок на %s ч.\nПлощадка %s, %s\nСрок сейчас: %s\nПричина: %s',
      p_hours, v_site.code, v_site.address, to_char(v_task.due_at at time zone v_zone, 'DD.MM HH24:MI'), v_reason)
    end,
    jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
      jsonb_build_object('text', case when s.lang = 'kk' then '✅ Ұзарту' else '✅ Продлить' end,
        'callback_data', 'we:y:' || v_request_id),
      jsonb_build_object('text', case when s.lang = 'kk' then '✖️ Бас тарту' else '✖️ Отказать' end,
        'callback_data', 'we:n:' || v_request_id)
    )))
  from (
    select distinct c.chat_id
    from public.direction_members m
    join public.telegram_user_chats c on c.user_id = m.user_id
    where m.direction_id = v_site.direction_id and m.role in ('akimat', 'inspector')
  ) r
  left join public.telegram_sessions s on s.chat_id = r.chat_id
  where not v_site.is_demo;

  return jsonb_build_object('request_id', v_request_id);
end;
$function$;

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
    update public.waste_tasks set due_at = v_due, reminded_at = null where id = v_task.id;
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

create or replace function public.waste_remind_deadlines()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row record;
  v_sent integer;
  v_reminded integer := 0;
begin
  for v_row in
    select t.id, t.due_at, t.assignee_id, s.code, s.address, s.direction_id, s.lat, s.lng, s.is_demo,
           coalesce(d.settings ->> 'time_zone', 'Asia/Almaty') as zone
    from public.waste_tasks t
    join public.waste_sites s on s.id = t.site_id
    join public.directions d on d.id = s.direction_id
    where t.status = 'open'
      and t.reminded_at is null
      and t.due_at > now()
      and t.due_at <= now() + make_interval(hours => coalesce((d.settings ->> 'reminder_hours')::integer, 3))
    for update of t
  loop
    -- Demo tasks are marked as reminded too, so they are not picked up again.
    update public.waste_tasks set reminded_at = now() where id = v_row.id;

    insert into public.telegram_outbox (chat_id, body, reply_markup)
    select
      r.chat_id,
      case
        when ses.lang = 'kk' then format(
          E'Мерзімі жақындап қалды: %s дейін.\nАлаң %s, %s',
          to_char(v_row.due_at at time zone v_row.zone, 'DD.MM HH24:MI'), v_row.code, v_row.address
        )
        else format(
          E'Скоро срок: до %s.\nПлощадка %s, %s',
          to_char(v_row.due_at at time zone v_row.zone, 'DD.MM HH24:MI'), v_row.code, v_row.address
        )
      end,
      public.waste_task_keyboard(v_row.id, ses.lang, v_row.lat, v_row.lng)
    from (
      select chat_id from public.telegram_user_chats
      where v_row.assignee_id is not null and user_id = v_row.assignee_id
      union
      select chat_id from public.telegram_carrier_chats
      where v_row.assignee_id is null and direction_id = v_row.direction_id
    ) r
    left join public.telegram_sessions ses on ses.chat_id = r.chat_id
    where not v_row.is_demo;

    get diagnostics v_sent = row_count;
    if v_sent > 0 then
      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_row.direction_id, 'task_deadline_reminder',
        format('Площадка %s: напоминание о сроке отправлено', v_row.code),
        'waste_task', v_row.id, jsonb_build_object('recipients', v_sent, 'due_at', v_row.due_at)
      );
      v_reminded := v_reminded + 1;
    end if;
  end loop;

  return jsonb_build_object('reminded', v_reminded);
end;
$function$;

create or replace function public.waste_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row record;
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
    select t.id, t.due_at, s.id as site_id, s.code, s.address, s.direction_id, s.is_demo,
           c.chat_id as escalation_chat_id
    from public.waste_tasks t
    join public.waste_sites s on s.id = t.site_id
    left join public.telegram_escalation_chats c on c.direction_id = s.direction_id
    where t.status <> 'done' and t.escalated_at is null and t.due_at < now()
    for update of t
  loop
    update public.waste_tasks set escalated_at = now() where id = v_row.id;

    insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
    values (
      'waste.task_escalated',
      'government',
      format('Просрочен вывоз: площадка %s', v_row.code),
      format('Срок вывоза по адресу %s истёк. Нужно вмешательство ответственного в акимате.', v_row.address),
      jsonb_build_object('task_id', v_row.id, 'site_id', v_row.site_id, 'direction_id', v_row.direction_id)
    );

    if v_row.escalation_chat_id is not null and not v_row.is_demo then
      insert into public.telegram_outbox (chat_id, body)
      values (
        v_row.escalation_chat_id,
        format('Просрочен вывоз: площадка %s, %s. Нужно вмешательство ответственного.', v_row.code, v_row.address)
      );
    end if;

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id,
      'task_overdue_escalates',
      format('Площадка %s: срок вывоза прошёл, эскалация в акимат', v_row.code),
      'waste_task',
      v_row.id,
      jsonb_build_object('due_at', v_row.due_at, 'telegram', v_row.escalation_chat_id is not null and not v_row.is_demo)
    );
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('stale', v_stale, 'escalated', v_escalated);
end;
$function$;

------------------------------------------------------------------ voice

create or replace function public.voice_ask_rating()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.status = 'resolved' and old.status <> 'resolved' and not new.is_demo then
    insert into public.telegram_outbox (chat_id, body, reply_markup)
    select distinct on (o.chat_id)
      o.chat_id,
      case when s.lang = 'kk' then 'Мәселе шынымен шешілді ме?' else 'Проблема действительно решена?' end,
      jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
        jsonb_build_object('text', case when s.lang = 'kk' then 'Шешілді' else 'Решено' end,
          'callback_data', 'rate:' || new.id || ':y'),
        jsonb_build_object('text', case when s.lang = 'kk' then 'Шешілген жоқ' else 'Не решено' end,
          'callback_data', 'rate:' || new.id || ':n')
      )))
    from public.voice_appeal_owners o
    join public.voice_appeals a on a.id = o.appeal_id
    left join public.telegram_sessions s on s.chat_id = o.chat_id
    where a.problem_id = new.id
      and not a.is_demo
      and not exists (
        select 1
        from public.ticket_subscriptions ts
        join public.public_tickets t on t.code = ts.code and t.kind = 'voice_appeal'
        join public.voice_appeals ta on ta.id = t.ref_id
        where ts.chat_id = o.chat_id and ta.problem_id = new.id
      );
  end if;
  return null;
end;
$function$;

create or replace function public.voice_resolve_problem(
  p_problem_id uuid, p_note text, p_actor_role text, p_via_demo boolean, p_after_photo_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_problem public.voice_problems%rowtype;
  v_topic public.voice_topics%rowtype;
  v_demo_enabled boolean;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_photo text := nullif(btrim(coalesce(p_after_photo_url, '')), '');
  v_notified integer;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('service', 'akimat') then
    raise exception 'Закрыть проблему может служба или акимат' using errcode = '42501';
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
  if v_note = '' then
    raise exception 'Опишите, что сделано' using errcode = 'P0001';
  end if;
  if v_photo is not null
     and v_photo !~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$' then
    raise exception 'Фото должно быть загружено в хранилище CityEye' using errcode = '22023';
  end if;

  update public.voice_problems
  set status = 'resolved', resolved_at = now(), resolution_note = v_note,
      after_photo_url = v_photo
  where id = p_problem_id;

  select * into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_resolved',
    format('Системная проблема «%s» закрыта', v_topic.name),
    'voice_problem', p_problem_id,
    jsonb_build_object('role', p_actor_role)
      || case when v_photo is not null then jsonb_build_object('after_photo_url', v_photo) else '{}'::jsonb end
  );

  -- Someone with several appeals in this problem hears about it once.
  -- A demo problem only clears its watchers.
  with told as (
    delete from public.voice_appeal_watchers w
    using public.voice_appeals a
    where a.id = w.appeal_id and a.problem_id = p_problem_id
    returning w.chat_id
  )
  insert into public.telegram_outbox (chat_id, body)
  select
    c.chat_id,
    case
      when s.lang = 'kk' then format(
        'Сіз хабарлаған «%s» мәселесі шешілді. Не істелді: %s',
        coalesce(v_topic.name_kk, v_topic.name), v_note
      )
      else format('Проблему «%s», о которой вы сообщали, решили. Что сделано: %s', v_topic.name, v_note)
    end
  from (select distinct chat_id from told) c
  left join public.telegram_sessions s on s.chat_id = c.chat_id
  where not v_problem.is_demo;

  get diagnostics v_notified = row_count;

  if v_notified > 0 then
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_problem.direction_id, 'problem_resolved_notifies',
      format('Проблема «%s» решена: жителям отправлено сообщение', v_topic.name),
      'voice_problem', p_problem_id, jsonb_build_object('recipients', v_notified)
    );
  end if;

  return jsonb_build_object('status', 'resolved', 'notified', v_notified);
end;
$function$;

create or replace function public.voice_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row record;
  v_escalated integer := 0;
begin
  for v_row in
    select p.id, p.direction_id, p.due_at, p.is_demo, t.name as topic, s.name as service, c.chat_id
    from public.voice_problems p
    join public.voice_topics t on t.id = p.topic_id
    join public.voice_services s on s.id = p.service_id
    left join public.telegram_escalation_chats c on c.direction_id = p.direction_id
    where p.status = 'open' and p.escalated_at is null and p.due_at < now()
    for update of p
  loop
    update public.voice_problems set escalated_at = now() where id = v_row.id;

    insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
    values (
      'voice.problem_escalated', 'government',
      format('Просрочена системная проблема: %s', v_row.topic),
      format('Срок истёк. Ответственный: %s.', v_row.service),
      jsonb_build_object('problem_id', v_row.id, 'direction_id', v_row.direction_id)
    );

    if v_row.chat_id is not null and not v_row.is_demo then
      insert into public.telegram_outbox (chat_id, body)
      values (v_row.chat_id, format('Просрочена системная проблема «%s». Ответственный: %s.', v_row.topic, v_row.service));
    end if;

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id, 'problem_overdue_escalates',
      format('Системная проблема «%s»: срок прошёл, эскалация в акимат', v_row.topic),
      'voice_problem', v_row.id, jsonb_build_object('due_at', v_row.due_at)
    );
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('escalated', v_escalated);
end;
$function$;

------------------------------------------------- digests and forecasts

create or replace function public.direction_send_digests()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_direction public.directions%rowtype;
  v_a integer;
  v_b integer;
  v_c integer;
  v_d integer;
  v_e integer;
  v_ru text;
  v_kk text;
  v_sent integer;
  v_total integer := 0;
begin
  perform public.waste_flag_repeat_overflows();

  for v_direction in select * from public.directions where is_active loop
    if v_direction.module = 'waste_sites' then
      -- Only demo sites: nothing real to report.
      continue when not exists (
        select 1 from public.waste_sites s
        where s.direction_id = v_direction.id and s.is_active and not s.is_demo
      );

      select
        count(*) filter (where t.status <> 'done' and t.due_at < now()),
        count(*) filter (where t.status = 'needs_review'),
        count(*) filter (where t.status <> 'done' and t.assignee_id is null)
      into v_a, v_b, v_c
      from public.waste_tasks t
      join public.waste_sites s on s.id = t.site_id
      where s.direction_id = v_direction.id and not s.is_demo;

      select count(*) into v_d from public.waste_sites s
      where s.direction_id = v_direction.id and s.is_active and not s.is_demo
        and (s.status_at is null or s.status_at < now() - make_interval(
          hours => coalesce((v_direction.settings ->> 'status_stale_hours')::integer, 24)));

      select count(*) into v_e from public.waste_sites s
      where s.direction_id = v_direction.id and not s.is_demo
        and s.repeat_flagged_at > now() - interval '30 days';

      v_ru := format(
        E'Сводка на утро: %s\nПросрочено заданий: %s\nЖдут решения: %s\nБез исполнителя: %s\nПлощадок без свежих данных: %s\nПовторно переполняются: %s',
        v_direction.name, v_a, v_b, v_c, v_d, v_e
      );
      v_kk := format(
        E'Таңғы жиынтық: %s\nМерзімі өткен тапсырмалар: %s\nШешім күтуде: %s\nОрындаушысыз: %s\nЖаңа дерегі жоқ алаңдар: %s\nҚайта толып кететіндер: %s',
        coalesce(v_direction.name_kk, v_direction.name), v_a, v_b, v_c, v_d, v_e
      );
    else
      -- Only demo appeals and problems: nothing real to report.
      continue when not exists (
        select 1 from public.voice_appeals a where a.direction_id = v_direction.id and not a.is_demo
      ) and not exists (
        select 1 from public.voice_problems p where p.direction_id = v_direction.id and not p.is_demo
      );

      select
        count(*) filter (where p.status = 'open' and p.due_at < now()),
        count(*) filter (where p.status = 'open'),
        count(*) filter (where p.status = 'open' and p.in_progress_at is null)
      into v_a, v_b, v_c
      from public.voice_problems p
      where p.direction_id = v_direction.id and not p.is_demo;

      select count(*) into v_d from public.voice_appeals a
      where a.direction_id = v_direction.id and not a.is_demo
        and a.created_at > now() - interval '1 day';

      v_ru := format(
        E'Сводка на утро: %s\nПросрочено проблем: %s\nОткрытых проблем: %s\nНе взяты в работу: %s\nНовых обращений за сутки: %s',
        v_direction.name, v_a, v_b, v_c, v_d
      );
      v_kk := format(
        E'Таңғы жиынтық: %s\nМерзімі өткен мәселелер: %s\nАшық мәселелер: %s\nЖұмысқа алынбаған: %s\nТәуліктегі жаңа өтініштер: %s',
        coalesce(v_direction.name_kk, v_direction.name), v_a, v_b, v_c, v_d
      );
    end if;

    insert into public.telegram_outbox (chat_id, body)
    select r.chat_id, case when s.lang = 'kk' then v_kk else v_ru end
    from (
      select c.chat_id from public.direction_members m
      join public.telegram_user_chats c on c.user_id = m.user_id
      where m.direction_id = v_direction.id and m.role in ('akimat', 'inspector', 'leader')
      union
      select chat_id from public.telegram_escalation_chats where direction_id = v_direction.id
    ) r
    left join public.telegram_sessions s on s.chat_id = r.chat_id;

    get diagnostics v_sent = row_count;
    if v_sent > 0 then
      insert into public.automation_log (direction_id, rule, summary, details)
      values (
        v_direction.id, 'daily_digest', 'Утренняя сводка отправлена в Telegram',
        jsonb_build_object('recipients', v_sent)
      );
      v_total := v_total + v_sent;
    end if;
  end loop;

  return jsonb_build_object('sent', v_total);
end;
$function$;

create or replace function public.direction_send_forecasts()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_direction public.directions%rowtype;
  v_a integer;
  v_b integer;
  v_min integer;
  v_radius numeric;
  v_days numeric;
  v_ru text;
  v_kk text;
  v_sent integer;
  v_total integer := 0;
begin
  for v_direction in select * from public.directions where is_active loop
    if v_direction.module = 'waste_sites' then
      select count(*) into v_a from public.waste_site_forecast(v_direction.id) f
      join public.waste_sites s on s.id = f.site_id
      where not s.is_demo and f.predicted_at < now() + interval '2 days';
      select count(*) into v_b from public.waste_task_risks(v_direction.id) r
      join public.waste_sites s on s.id = r.site_id
      where not s.is_demo;
      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nВероятно переполнятся за 2 дня: %s\nМогут не успеть к сроку: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\n2 күнде толып кетуі мүмкін: %s\nМерзімге үлгермеуі мүмкін: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    else
      -- voice_near_systemic and voice_topic_trends, counted on real appeals only
      -- (their results carry no demo mark, so the counts are made here).
      v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
      v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
      v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

      with waiting as (
        select a.topic_id, a.district_id, a.lat, a.lng
        from public.voice_appeals a
        where a.direction_id = v_direction.id and not a.is_demo
          and a.problem_id is null and a.lat is not null
          and a.created_at > now() - make_interval(secs => v_days * 86400)
      ),
      neighbours as (
        select w.topic_id, w.district_id, (
          select count(*)::integer from waiting o
          where o.topic_id = w.topic_id
            and public.voice_distance_m(w.lat, w.lng, o.lat, o.lng) <= v_radius
        ) as appeals
        from waiting w
      )
      select count(*) into v_a from (
        select distinct n.topic_id, n.district_id from neighbours n
        where n.appeals >= greatest(2, ceil(v_min * 0.6)) and n.appeals < v_min
      ) g;

      select count(*) into v_b from (
        select a.topic_id,
          count(*) filter (where a.created_at > now() - interval '7 days') as w1,
          count(*) filter (where a.created_at <= now() - interval '7 days' and a.created_at > now() - interval '14 days') as w2,
          count(*) filter (where a.created_at <= now() - interval '14 days') as w3
        from public.voice_appeals a
        where a.direction_id = v_direction.id and not a.is_demo
          and a.created_at > now() - interval '21 days'
        group by a.topic_id
      ) c
      where c.w1 > c.w2 and c.w2 > c.w3 and c.w1 >= 3;

      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nСкоро могут стать системными: %s\nТемы растут третью неделю: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\nЖақында жүйелі болуы мүмкін: %s\nҮшінші апта өсіп жатқан тақырыптар: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    end if;

    insert into public.telegram_outbox (chat_id, body)
    select r.chat_id, case when s.lang = 'kk' then v_kk else v_ru end
    from (
      select c.chat_id from public.direction_members m
      join public.telegram_user_chats c on c.user_id = m.user_id
      where m.direction_id = v_direction.id and m.role in ('akimat', 'inspector', 'leader')
    ) r
    left join public.telegram_sessions s on s.chat_id = r.chat_id;

    get diagnostics v_sent = row_count;
    v_total := v_total + v_sent;
  end loop;

  return jsonb_build_object('sent', v_total);
end;
$function$;

------------------------------------------------------------------ grants

revoke all on function public.waste_notify_carriers(uuid, public.waste_sites, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.waste_notify_carriers(uuid, public.waste_sites, timestamptz, text, text) to service_role;
revoke all on function public.waste_apply_status(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.waste_apply_status(uuid, text, text, text) to service_role;
revoke all on function public.waste_assign_task(uuid, uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.waste_assign_task(uuid, uuid, text, uuid, boolean) to service_role;
revoke all on function public.waste_request_extension(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.waste_request_extension(uuid, uuid, integer, text) to service_role;
revoke all on function public.waste_decide_extension(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.waste_decide_extension(uuid, boolean, uuid) to service_role;
revoke all on function public.waste_remind_deadlines() from public, anon, authenticated;
grant execute on function public.waste_remind_deadlines() to service_role;
revoke all on function public.waste_run_rules() from public, anon, authenticated;
grant execute on function public.waste_run_rules() to service_role;
revoke all on function public.voice_ask_rating() from public, anon, authenticated;
grant execute on function public.voice_ask_rating() to service_role;
revoke all on function public.voice_resolve_problem(uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.voice_resolve_problem(uuid, text, text, boolean, text) to service_role;
revoke all on function public.voice_run_rules() from public, anon, authenticated;
grant execute on function public.voice_run_rules() to service_role;
revoke all on function public.direction_send_digests() from public, anon, authenticated;
grant execute on function public.direction_send_digests() to service_role;
revoke all on function public.direction_send_forecasts() from public, anon, authenticated;
grant execute on function public.direction_send_forecasts() to service_role;
