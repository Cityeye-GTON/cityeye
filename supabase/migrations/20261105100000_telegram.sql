-- Telegram channel: residents report by QR without an account, and hear back
-- when their site is cleaned. A chat id is all that is stored about them.
-- These tables are for the server only: no public read or write.

create table if not exists public.telegram_sessions (
  chat_id bigint primary key,
  site_id uuid references public.waste_sites (id) on delete cascade,
  status text check (status in ('clean', 'full', 'overflowing')),
  last_report_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.telegram_watchers (
  chat_id bigint not null,
  site_id uuid not null references public.waste_sites (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (chat_id, site_id)
);

create table if not exists public.telegram_outbox (
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null,
  body text not null,
  photo_url text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

-- Who hears about overdue tasks. Kept apart from directions.settings, which is public.
create table if not exists public.telegram_escalation_chats (
  direction_id uuid primary key references public.directions (id) on delete cascade,
  chat_id bigint not null
);

create index if not exists telegram_outbox_pending_idx
  on public.telegram_outbox (created_at)
  where status = 'pending';

alter table public.telegram_sessions enable row level security;
alter table public.telegram_watchers enable row level security;
alter table public.telegram_outbox enable row level security;
alter table public.telegram_escalation_chats enable row level security;

revoke all on public.telegram_sessions, public.telegram_watchers, public.telegram_outbox, public.telegram_escalation_chats
  from anon, authenticated;
grant all on public.telegram_sessions, public.telegram_watchers, public.telegram_outbox, public.telegram_escalation_chats
  to service_role;

-- A site turning clean tells everyone waiting on it, with the photo.
create or replace function public.waste_apply_status(
  p_site_id uuid,
  p_status text,
  p_photo_url text,
  p_role text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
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
    select chat_id, format('Площадку по адресу %s убрали. Спасибо, что сообщили!', v_site.address), p_photo_url
    from notified;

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
$$;

-- Same rules as before, plus a message to the responsible person's chat when
-- the direction has one in telegram_escalation_chats.
create or replace function public.waste_run_rules()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
    select t.id, t.due_at, s.id as site_id, s.code, s.address, s.direction_id,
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

    if v_row.escalation_chat_id is not null then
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
      jsonb_build_object('due_at', v_row.due_at, 'telegram', v_row.escalation_chat_id is not null)
    );
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('stale', v_stale, 'escalated', v_escalated);
end;
$$;

revoke all on function public.waste_apply_status(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.waste_run_rules() from public, anon, authenticated;
