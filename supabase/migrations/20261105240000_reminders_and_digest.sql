-- The system reminds people instead of waiting to be looked at: an account connects
-- its Telegram chat, the assigned carrier hears about a task and its deadline, the
-- akimat gets a morning summary, and a site that keeps overflowing gets flagged.

create table if not exists public.telegram_user_chats (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists telegram_user_chats_chat_idx on public.telegram_user_chats (chat_id);

create table if not exists public.telegram_link_tokens (
  token_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day',
  used_at timestamptz
);

alter table public.telegram_user_chats enable row level security;
alter table public.telegram_link_tokens enable row level security;
revoke all on public.telegram_user_chats, public.telegram_link_tokens from anon, authenticated;
grant all on public.telegram_user_chats, public.telegram_link_tokens to service_role;

alter table public.telegram_carrier_chats
  add column if not exists user_id uuid references public.profiles (id) on delete cascade;

alter table public.waste_tasks add column if not exists reminded_at timestamptz;
alter table public.waste_sites add column if not exists repeat_flagged_at timestamptz;

-- A carrier's chat follows their role: removing someone stops their messages.
create or replace function public.direction_members_sync_telegram()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.telegram_carrier_chats
    where direction_id = old.direction_id and user_id = old.user_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.role = 'carrier' then
    insert into public.telegram_carrier_chats (direction_id, chat_id, user_id)
    select new.direction_id, c.chat_id, new.user_id
    from public.telegram_user_chats c
    where c.user_id = new.user_id
    on conflict (direction_id, chat_id) do update set user_id = excluded.user_id;
  end if;
  return null;
end;
$$;

drop trigger if exists direction_members_sync_telegram on public.direction_members;
create trigger direction_members_sync_telegram
after insert or update or delete on public.direction_members
for each row execute function public.direction_members_sync_telegram();

create or replace function public.telegram_create_account_link(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text := encode(extensions.gen_random_bytes(20), 'hex');
begin
  update public.telegram_link_tokens set used_at = now()
  where user_id = p_user_id and used_at is null;

  insert into public.telegram_link_tokens (token_hash, user_id)
  values (public.direction_invite_hash(v_token), p_user_id);

  return v_token;
end;
$$;

create or replace function public.telegram_link_account(p_token text, p_chat_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.telegram_link_tokens%rowtype;
  v_member record;
begin
  select * into v_link from public.telegram_link_tokens
  where token_hash = public.direction_invite_hash(p_token)
  for update;
  if not found or v_link.used_at is not null or v_link.expires_at < now() then
    return jsonb_build_object('linked', false);
  end if;

  update public.telegram_link_tokens set used_at = now() where token_hash = v_link.token_hash;

  -- One chat serves one account: a shared phone shouldn't get two people's tasks.
  delete from public.telegram_carrier_chats where chat_id = p_chat_id and user_id is not null;
  delete from public.telegram_user_chats where chat_id = p_chat_id;
  delete from public.telegram_carrier_chats where user_id = v_link.user_id;

  insert into public.telegram_user_chats (user_id, chat_id)
  values (v_link.user_id, p_chat_id)
  on conflict (user_id) do update set chat_id = excluded.chat_id, created_at = now();

  for v_member in
    select direction_id, role from public.direction_members where user_id = v_link.user_id
  loop
    if v_member.role = 'carrier' then
      insert into public.telegram_carrier_chats (direction_id, chat_id, user_id)
      values (v_member.direction_id, p_chat_id, v_link.user_id)
      on conflict (direction_id, chat_id) do update set user_id = excluded.user_id;
    end if;

    insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
    values (
      v_member.direction_id, false, 'telegram_connected', 'Сотрудник подключил Telegram',
      jsonb_build_object('user_id', v_link.user_id, 'role', v_member.role)
    );
  end loop;

  return jsonb_build_object('linked', true);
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
  v_users integer;
begin
  delete from public.telegram_carrier_chats where chat_id = p_chat_id;
  get diagnostics v_carriers = row_count;
  delete from public.telegram_escalation_chats where chat_id = p_chat_id;
  get diagnostics v_escalations = row_count;
  delete from public.telegram_user_chats where chat_id = p_chat_id;
  get diagnostics v_users = row_count;
  return v_carriers + v_escalations + v_users;
end;
$$;

-- As before, and now the carrier it goes to hears about it.
create or replace function public.waste_assign_task(
  p_task_id uuid,
  p_assignee_id uuid,
  p_actor_role text,
  p_actor_user_id uuid,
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
      reminded_at = null
  where id = p_task_id;

  if p_assignee_id is not null then
    select coalesce(settings ->> 'time_zone', 'Asia/Almaty') into v_zone
    from public.directions where id = v_site.direction_id;
    v_due := to_char(v_task.due_at at time zone v_zone, 'DD.MM HH24:MI');

    insert into public.telegram_outbox (chat_id, body, photo_url)
    select
      c.chat_id,
      case
        when s.lang = 'kk' then format(E'Сізге тапсырма тағайындалды.\nАлаң %s, %s\nМерзімі: %s', v_site.code, v_site.address, v_due)
        else format(E'Вам назначено задание.\nПлощадка %s, %s\nСрок: %s', v_site.code, v_site.address, v_due)
      end,
      v_task.before_photo_url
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

-- Once per task, some hours before its deadline: the assignee, or every carrier
-- when nobody is assigned yet.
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
    select t.id, t.due_at, t.assignee_id, s.code, s.address, s.direction_id,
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

    insert into public.telegram_outbox (chat_id, body)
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
      end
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

-- A site that keeps overflowing is a planning problem, not a one-off. Flagged at most
-- once per window. It's a recommendation: what to do about it stays with a person.
create or replace function public.waste_flag_repeat_overflows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_flagged integer := 0;
begin
  for v_row in
    select s.id, s.code, s.direction_id, count(*) as overflows
    from public.waste_sites s
    join public.directions d on d.id = s.direction_id
    join public.waste_status_reports r on r.site_id = s.id
    where s.is_active
      and r.status = 'overflowing'
      and r.created_at > now() - interval '30 days'
      and (s.repeat_flagged_at is null or s.repeat_flagged_at < now() - interval '30 days')
    group by s.id, s.code, s.direction_id, d.settings
    having count(*) >= coalesce((d.settings ->> 'repeat_overflow_count')::integer, 5)
  loop
    update public.waste_sites set repeat_flagged_at = now() where id = v_row.id;

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id, 'site_repeat_overflow',
      format('Площадка %s: %s переполнений за 30 дней. Возможно, нужен вывоз чаще или больше контейнеров', v_row.code, v_row.overflows),
      'waste_site', v_row.id, jsonb_build_object('overflows', v_row.overflows)
    );
    v_flagged := v_flagged + 1;
  end loop;

  return v_flagged;
end;
$$;

-- The morning summary, for people who decide. Nothing to report still gets said:
-- silence shouldn't look like a broken bot.
create or replace function public.direction_send_digests()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
      select
        count(*) filter (where t.status <> 'done' and t.due_at < now()),
        count(*) filter (where t.status = 'needs_review'),
        count(*) filter (where t.status <> 'done' and t.assignee_id is null)
      into v_a, v_b, v_c
      from public.waste_tasks t
      join public.waste_sites s on s.id = t.site_id
      where s.direction_id = v_direction.id;

      select count(*) into v_d from public.waste_sites s
      where s.direction_id = v_direction.id and s.is_active
        and (s.status_at is null or s.status_at < now() - make_interval(
          hours => coalesce((v_direction.settings ->> 'status_stale_hours')::integer, 24)));

      select count(*) into v_e from public.waste_sites s
      where s.direction_id = v_direction.id and s.repeat_flagged_at > now() - interval '30 days';

      v_ru := format(
        E'Сводка на утро: %s\nПросрочено заданий: %s\nЖдут решения: %s\nБез исполнителя: %s\nПлощадок без свежих данных: %s\nПовторно переполняются: %s',
        v_direction.name, v_a, v_b, v_c, v_d, v_e
      );
      v_kk := format(
        E'Таңғы жиынтық: %s\nМерзімі өткен тапсырмалар: %s\nШешім күтуде: %s\nОрындаушысыз: %s\nЖаңа дерегі жоқ алаңдар: %s\nҚайта толып кететіндер: %s',
        coalesce(v_direction.name_kk, v_direction.name), v_a, v_b, v_c, v_d, v_e
      );
    else
      select
        count(*) filter (where p.status = 'open' and p.due_at < now()),
        count(*) filter (where p.status = 'open'),
        count(*) filter (where p.status = 'open' and p.in_progress_at is null)
      into v_a, v_b, v_c
      from public.voice_problems p
      where p.direction_id = v_direction.id;

      select count(*) into v_d from public.voice_appeals a
      where a.direction_id = v_direction.id and a.created_at > now() - interval '1 day';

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
      where m.direction_id = v_direction.id and m.role in ('akimat', 'inspector')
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
$$;

-- Same rules, with the two new settings.
create or replace function public.direction_update_settings(
  p_direction_slug text,
  p_changes jsonb,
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
  v_key text;
  v_value jsonb;
  v_field record;
  v_number numeric;
  v_old jsonb;
  v_changed jsonb := '{}'::jsonb;
  v_lines text[] := '{}';
begin
  select * into v_direction from public.directions
  where slug = p_direction_slug and is_active
  for update;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Нет изменений' using errcode = 'P0001';
  end if;

  for v_key, v_value in select * from jsonb_each(p_changes) loop
    select * into v_field
    from (values
      ('waste_sites', 'status_stale_hours', 'Статус устаревает через, ч', 1, 720),
      ('waste_sites', 'carrier_deadline_hours', 'Срок перевозчику, ч', 1, 720),
      ('waste_sites', 'reminder_hours', 'Напоминание до срока, ч', 1, 72),
      ('waste_sites', 'repeat_overflow_count', 'Переполнений для рекомендации', 2, 100),
      ('district_voice', 'systemic_min_reports', 'Обращений для системной проблемы', 2, 100),
      ('district_voice', 'systemic_radius_m', 'Радиус, м', 50, 5000),
      ('district_voice', 'systemic_window_days', 'Период, дней', 1, 365)
    ) as f(module, key, label, min_value, max_value)
    where f.module = v_direction.module and f.key = v_key;
    if not found then
      raise exception 'Неизвестная настройка' using errcode = 'P0001';
    end if;

    if jsonb_typeof(v_value) <> 'number' then
      raise exception '%: нужно целое число', v_field.label using errcode = 'P0001';
    end if;
    v_number := (v_value #>> '{}')::numeric;
    if v_number <> trunc(v_number) then
      raise exception '%: нужно целое число', v_field.label using errcode = 'P0001';
    end if;
    if v_number < v_field.min_value or v_number > v_field.max_value then
      raise exception '%: от % до %', v_field.label, v_field.min_value, v_field.max_value
        using errcode = 'P0001';
    end if;

    v_old := v_direction.settings -> v_key;
    if v_old is distinct from v_value then
      v_changed := v_changed || jsonb_build_object(
        v_key, jsonb_build_object('from', v_old, 'to', v_value)
      );
      v_lines := v_lines || format('%s: %s → %s', v_field.label, coalesce(v_old #>> '{}', 'не задано'), v_number);
      v_direction.settings := v_direction.settings || jsonb_build_object(v_key, v_value);
    end if;
  end loop;

  if v_changed = '{}'::jsonb then
    return v_direction.settings;
  end if;

  update public.directions set settings = v_direction.settings where id = v_direction.id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'settings_changed',
    format('Изменены настройки. %s', array_to_string(v_lines, '; ')),
    jsonb_build_object('role', p_actor_role, 'changes', v_changed)
  );

  return v_direction.settings;
end;
$$;

revoke all on function public.direction_members_sync_telegram() from public, anon, authenticated;
revoke all on function public.telegram_create_account_link(uuid) from public, anon, authenticated;
revoke all on function public.telegram_link_account(text, bigint) from public, anon, authenticated;
revoke all on function public.waste_remind_deadlines() from public, anon, authenticated;
revoke all on function public.waste_flag_repeat_overflows() from public, anon, authenticated;
revoke all on function public.direction_send_digests() from public, anon, authenticated;
grant execute on function public.telegram_create_account_link(uuid) to service_role;
grant execute on function public.telegram_link_account(text, bigint) to service_role;

select cron.schedule('waste-reminders', '*/15 * * * *', 'select public.waste_remind_deadlines()');
-- 04:00 UTC is 09:00 in Kazakhstan.
select cron.schedule('daily-digest', '0 4 * * *', 'select public.direction_send_digests()');
