-- Connecting people to the bot by a one-time link, so nobody has to find and
-- type a chat id: carriers get new tasks, a responsible person gets escalations.

create table if not exists public.telegram_carrier_chats (
  direction_id uuid not null references public.directions (id) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now(),
  primary key (direction_id, chat_id)
);

create table if not exists public.telegram_invites (
  token text primary key,
  direction_id uuid not null references public.directions (id) on delete cascade,
  purpose text not null check (purpose in ('carrier', 'escalation')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

alter table public.telegram_carrier_chats enable row level security;
alter table public.telegram_invites enable row level security;

revoke all on public.telegram_carrier_chats, public.telegram_invites from anon, authenticated;
grant all on public.telegram_carrier_chats, public.telegram_invites to service_role;

-- Only the server calls these, after checking who is acting.
create or replace function public.telegram_create_invite(
  p_direction_slug text,
  p_purpose text,
  p_actor_role text,
  p_via_demo boolean
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_token text := encode(extensions.gen_random_bytes(20), 'hex');
begin
  select * into v_direction from public.directions where slug = p_direction_slug and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('inspector', 'akimat') then
    raise exception 'Приглашать может только сотрудник' using errcode = '42501';
  end if;
  if p_via_demo and not coalesce((v_direction.settings ->> 'demo_enabled')::boolean, false) then
    raise exception 'Демо-режим выключен' using errcode = '42501';
  end if;
  if p_purpose not in ('carrier', 'escalation') then
    raise exception 'Неизвестный тип приглашения' using errcode = 'P0001';
  end if;

  insert into public.telegram_invites (token, direction_id, purpose)
  values (v_token, v_direction.id, p_purpose);

  return v_token;
end;
$$;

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
    insert into public.telegram_escalation_chats (direction_id, chat_id)
    values (v_invite.direction_id, p_chat_id)
    on conflict (direction_id) do update set chat_id = excluded.chat_id;
  end if;

  update public.telegram_invites set used_at = now() where token = p_token;
  select * into v_direction from public.directions where id = v_invite.direction_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_invite.direction_id, false, 'telegram_connected',
    case
      when v_invite.purpose = 'carrier' then 'К боту подключён перевозчик'
      else 'К боту подключён ответственный за эскалации'
    end,
    jsonb_build_object('purpose', v_invite.purpose)
  );

  return jsonb_build_object(
    'accepted', true,
    'purpose', v_invite.purpose,
    'direction', v_direction.name,
    'region', v_direction.region
  );
end;
$$;

create or replace function public.telegram_disconnect(p_chat_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_carriers integer;
  v_escalations integer;
begin
  delete from public.telegram_carrier_chats where chat_id = p_chat_id;
  get diagnostics v_carriers = row_count;
  delete from public.telegram_escalation_chats where chat_id = p_chat_id;
  get diagnostics v_escalations = row_count;
  return v_carriers + v_escalations;
end;
$$;

-- Tell the direction's carriers about a task. Logged only when someone is told.
create or replace function public.waste_notify_carriers(
  p_task_id uuid,
  p_site public.waste_sites,
  p_due_at timestamptz,
  p_photo_url text,
  p_headline text
)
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

  insert into public.telegram_outbox (chat_id, body, photo_url)
  select
    c.chat_id,
    format(
      E'%s\nПлощадка %s, %s\nСрок: %s',
      p_headline, p_site.code, p_site.address,
      to_char(p_due_at at time zone v_zone, 'DD.MM HH24:MI')
    ),
    p_photo_url
  from public.telegram_carrier_chats c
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

create or replace function public.waste_submit_status(
  p_site_id uuid,
  p_status text,
  p_photo_url text,
  p_demo_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site public.waste_sites%rowtype;
  v_role text;
  v_report_id uuid;
  v_hours numeric;
  v_task_id uuid;
  v_due_at timestamptz;
  v_task_created boolean := false;
begin
  select * into v_site from public.waste_sites where id = p_site_id and is_active;
  if not found then
    raise exception 'Площадка не найдена' using errcode = 'P0002';
  end if;
  if p_status not in ('clean', 'full', 'overflowing') then
    raise exception 'Неизвестный статус' using errcode = 'P0001';
  end if;
  perform public.waste_require_photo(p_photo_url, 'площадки');

  v_role := public.waste_actor_role(v_site.direction_id, v_site.is_demo, p_demo_role);
  v_report_id := public.waste_apply_status(p_site_id, p_status, p_photo_url, v_role);

  if p_status = 'overflowing' then
    select id into v_task_id
    from public.waste_tasks
    where site_id = p_site_id and status <> 'done'
    for update;

    if found then
      update public.waste_tasks set report_count = report_count + 1 where id = v_task_id;
    else
      select coalesce((settings ->> 'carrier_deadline_hours')::numeric, 24)
      into v_hours
      from public.directions
      where id = v_site.direction_id;

      v_due_at := now() + make_interval(secs => v_hours * 3600);

      insert into public.waste_tasks (site_id, before_photo_url, due_at)
      values (p_site_id, p_photo_url, v_due_at)
      returning id into v_task_id;

      v_task_created := true;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_site.direction_id,
        'overflow_creates_task',
        format('Площадка %s переполнена: создано задание перевозчику', v_site.code),
        'waste_task',
        v_task_id,
        jsonb_build_object('site_id', p_site_id, 'report_id', v_report_id, 'deadline_hours', v_hours, 'due_at', v_due_at)
      );

      perform public.waste_notify_carriers(v_task_id, v_site, v_due_at, p_photo_url, 'Новое задание на вывоз');
    end if;
  end if;

  return jsonb_build_object(
    'report_id', v_report_id,
    'reporter_role', v_role,
    'task_id', v_task_id,
    'task_created', v_task_created
  );
end;
$$;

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

revoke all on function public.telegram_create_invite(text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.telegram_accept_invite(text, bigint) from public, anon, authenticated;
revoke all on function public.telegram_disconnect(bigint) from public, anon, authenticated;
revoke all on function public.waste_notify_carriers(uuid, public.waste_sites, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.telegram_create_invite(text, text, text, boolean) to service_role;
grant execute on function public.telegram_accept_invite(text, bigint) to service_role;
grant execute on function public.telegram_disconnect(bigint) to service_role;
