-- Carriers work from Telegram: take a task, send the "after" photo, ask for
-- more time. Every button is a person's decision; each one is logged. A chat
-- acts only as the account it is linked to, with that account's role.

alter table public.waste_tasks add column if not exists accepted_at timestamptz;

alter table public.telegram_sessions
  add column if not exists carrier_task_id uuid references public.waste_tasks (id) on delete set null,
  add column if not exists carrier_step text,
  add column if not exists extension_hours integer;

alter table public.telegram_sessions drop constraint if exists telegram_sessions_carrier_step_check;
alter table public.telegram_sessions
  add constraint telegram_sessions_carrier_step_check
  check (carrier_step = any (array['after_photo', 'extension_reason']));
alter table public.telegram_sessions drop constraint if exists telegram_sessions_extension_hours_check;
alter table public.telegram_sessions
  add constraint telegram_sessions_extension_hours_check check (extension_hours between 1 and 72);

create table if not exists public.waste_extension_requests (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.waste_tasks (id) on delete cascade,
  requested_by uuid not null,
  hours integer not null check (hours between 1 and 72),
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists waste_extension_requests_one_pending
  on public.waste_extension_requests (task_id) where status = 'pending';

alter table public.waste_extension_requests enable row level security;
revoke all on public.waste_extension_requests from anon, authenticated;
grant all on public.waste_extension_requests to service_role;

-- The buttons under every message about a task.
create or replace function public.waste_task_keyboard(p_task_id uuid, p_lang text, p_lat double precision, p_lng double precision)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object('inline_keyboard', jsonb_build_array(
    jsonb_build_array(
      jsonb_build_object('text', case when p_lang = 'kk' then '✅ Аламын' else '✅ Беру' end,
        'callback_data', 'wt:take:' || p_task_id),
      jsonb_build_object('text', case when p_lang = 'kk' then '📷 Әкетілді' else '📷 Вывезено' end,
        'callback_data', 'wt:done:' || p_task_id)
    ),
    jsonb_build_array(
      jsonb_build_object('text', case when p_lang = 'kk' then '🗺 Бағыт' else '🗺 Маршрут' end,
        'url', format('https://yandex.ru/maps/?rtext=~%s,%s&rtt=auto', p_lat, p_lng)),
      jsonb_build_object('text', case when p_lang = 'kk' then '⏳ Көбірек уақыт' else '⏳ Нужно больше времени' end,
        'callback_data', 'wt:more:' || p_task_id)
    )
  ));
$$;

-- A carrier takes a task: an unassigned one becomes theirs, their own one is marked as taken.
create or replace function public.waste_take_task(p_task_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.waste_tasks%rowtype;
  v_site public.waste_sites%rowtype;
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
    raise exception 'Взять задание может перевозчик этого направления' using errcode = '42501';
  end if;
  if v_task.status <> 'open' then
    raise exception 'Задание уже не открыто' using errcode = 'P0001';
  end if;
  if v_task.assignee_id is not null and v_task.assignee_id <> p_user_id then
    raise exception 'Это задание назначено другому перевозчику' using errcode = '42501';
  end if;
  if v_task.assignee_id = p_user_id and v_task.accepted_at is not null then
    return jsonb_build_object('taken', true, 'already', true, 'due_at', v_task.due_at);
  end if;

  update public.waste_tasks
  set assignee_id = p_user_id,
      assigned_at = coalesce(assigned_at, now()),
      accepted_at = now()
  where id = p_task_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id, false, 'task_taken',
    format('Площадка %s: перевозчик взял задание', v_site.code),
    'waste_task', p_task_id,
    jsonb_build_object('user_id', p_user_id, 'was_unassigned', v_task.assignee_id is null, 'via', 'telegram')
  );

  return jsonb_build_object('taken', true, 'already', false, 'due_at', v_task.due_at);
end;
$$;

create or replace function public.waste_request_extension(p_task_id uuid, p_user_id uuid, p_hours integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  left join public.telegram_sessions s on s.chat_id = r.chat_id;

  return jsonb_build_object('request_id', v_request_id);
end;
$$;

-- An employee decides. Only a pending request can be decided, so two people
-- pressing at once can't both change the deadline.
create or replace function public.waste_decide_extension(p_request_id uuid, p_approve boolean, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  where c.user_id = v_request.requested_by;

  return jsonb_build_object('decided', true, 'approved', p_approve, 'due_at', v_due);
end;
$$;

-- The same messages as before, now with the buttons.
create or replace function public.waste_notify_carriers(p_task_id uuid, p_site waste_sites, p_due_at timestamp with time zone, p_photo_url text, p_headline text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_zone text;
  v_notified integer;
begin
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
$$;

create or replace function public.waste_assign_task(p_task_id uuid, p_assignee_id uuid, p_actor_role text, p_actor_user_id uuid, p_via_demo boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  if p_assignee_id is not null then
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
$$;

create or replace function public.waste_remind_deadlines()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_sent integer;
  v_reminded integer := 0;
begin
  for v_row in
    select t.id, t.due_at, t.assignee_id, s.code, s.address, s.direction_id, s.lat, s.lng,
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
    left join public.telegram_sessions ses on ses.chat_id = r.chat_id;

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
$$;

revoke all on function public.waste_task_keyboard(uuid, text, double precision, double precision) from public, anon, authenticated;
revoke all on function public.waste_take_task(uuid, uuid) from public, anon, authenticated;
revoke all on function public.waste_request_extension(uuid, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.waste_decide_extension(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.waste_take_task(uuid, uuid) to service_role;
grant execute on function public.waste_request_extension(uuid, uuid, integer, text) to service_role;
grant execute on function public.waste_decide_extension(uuid, boolean, uuid) to service_role;
