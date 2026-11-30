-- P7, task 1: overdue messages go up to three levels per direction.
--
--   escalation_levels          — up to 3 levels: name, hours after the deadline, on/off.
--                                The last enabled level is the ceiling.
--   telegram_escalation_chats  — gets a level; several recipients per level.
--   telegram_invites.level     — an escalation invite says which level it connects.
--   escalation_steps           — which level went out for which task/problem and
--                                cycle; also the guard against sending twice.
--   escalation_cycle           — on waste_tasks and voice_problems; a return to
--                                work starts a new cycle (task 2).
--
-- Every direction starts with level 1 «Ответственный», 0 h, on — exactly what
-- happens now. Messages already sent become level 1 of cycle 1, so nothing is
-- sent again. The morning digest goes to level 1 only.
--
-- Settings functions follow direction_update_settings: same roles
-- (direction_assert_can_configure), every change logged as settings_changed.

----------------------------------------------------------------- tables

create table if not exists public.escalation_levels (
  direction_id uuid not null references public.directions (id) on delete cascade,
  level smallint not null check (level between 1 and 3),
  name text check (name is null or char_length(name) between 1 and 60),
  delay_hours integer not null default 0 check (delay_hours between 0 and 720),
  enabled boolean not null default false,
  enabled_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (direction_id, level),
  check (not enabled or (name is not null and enabled_at is not null))
);

create table if not exists public.escalation_steps (
  id bigserial primary key,
  entity_type text not null check (entity_type in ('waste_task', 'voice_problem')),
  entity_id uuid not null,
  direction_id uuid not null references public.directions (id) on delete cascade,
  cycle integer not null,
  level smallint not null check (level between 1 and 3),
  sent_at timestamptz not null default now(),
  recipients integer not null default 0,
  unique (entity_type, entity_id, cycle, level)
);

create index if not exists escalation_steps_direction_idx
  on public.escalation_steps (direction_id, sent_at desc);

alter table public.escalation_levels enable row level security;
alter table public.escalation_steps enable row level security;
revoke all on public.escalation_levels, public.escalation_steps from anon, authenticated;
grant all on public.escalation_levels, public.escalation_steps to service_role;
revoke all on sequence public.escalation_steps_id_seq from anon, authenticated;
grant all on sequence public.escalation_steps_id_seq to service_role;

alter table public.waste_tasks add column if not exists escalation_cycle integer not null default 1;
alter table public.voice_problems add column if not exists escalation_cycle integer not null default 1;

-- Several recipients per level; existing chats are level 1. created_at keeps
-- «Получатель N» numbering stable.
alter table public.telegram_escalation_chats
  add column if not exists level smallint not null default 1 check (level between 1 and 3),
  add column if not exists created_at timestamptz not null default now();
alter table public.telegram_escalation_chats drop constraint if exists telegram_escalation_chats_pkey;
alter table public.telegram_escalation_chats add primary key (direction_id, level, chat_id);

-- Escalation invites name their level. Links already handed out connect level 1.
alter table public.telegram_invites
  add column if not exists level smallint check (level between 1 and 3);
update public.telegram_invites set level = 1 where purpose = 'escalation' and level is null;
alter table public.telegram_invites drop constraint if exists telegram_invites_escalation_level;
alter table public.telegram_invites
  add constraint telegram_invites_escalation_level check (purpose <> 'escalation' or level is not null);

------------------------------------------------------------ initial data

-- enabled_at = the direction's start: level 1 behaves as before for every task.
insert into public.escalation_levels (direction_id, level, name, delay_hours, enabled, enabled_at)
select d.id, 1, 'Ответственный', 0, true, d.created_at
from public.directions d
on conflict (direction_id, level) do nothing;

insert into public.escalation_steps (entity_type, entity_id, direction_id, cycle, level, sent_at, recipients)
select 'waste_task', t.id, s.direction_id, 1, 1, t.escalated_at, 0
from public.waste_tasks t
join public.waste_sites s on s.id = t.site_id
where t.escalated_at is not null
on conflict (entity_type, entity_id, cycle, level) do nothing;

insert into public.escalation_steps (entity_type, entity_id, direction_id, cycle, level, sent_at, recipients)
select 'voice_problem', p.id, p.direction_id, 1, 1, p.escalated_at, 0
from public.voice_problems p
where p.escalated_at is not null
on conflict (entity_type, entity_id, cycle, level) do nothing;

-- A new direction gets level 1 at once.
create or replace function public.escalation_levels_seed_direction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.escalation_levels (direction_id, level, name, delay_hours, enabled, enabled_at)
  values (new.id, 1, 'Ответственный', 0, true, now())
  on conflict (direction_id, level) do nothing;
  return new;
end;
$$;

drop trigger if exists directions_seed_escalation_levels on public.directions;
create trigger directions_seed_escalation_levels
  after insert on public.directions
  for each row execute function public.escalation_levels_seed_direction();

---------------------------------------------------------------- reading

-- Always three levels (missing ones come back switched off). Recipients are
-- identified by md5 of the chat id: the chat id itself never leaves the database.
-- telegram_sessions keeps no chat name, so recipients are «Получатель N».
create or replace function public.escalation_get_levels(p_direction_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
begin
  select * into v_direction from public.directions where slug = p_direction_slug and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;

  return (
    select jsonb_agg(
      jsonb_build_object(
        'level', g.level,
        'name', l.name,
        'delay_hours', l.delay_hours,
        'enabled', coalesce(l.enabled, false),
        'recipients', coalesce((
          select jsonb_agg(
            jsonb_build_object('recipient', r.recipient, 'label', 'Получатель ' || r.n)
            order by r.n
          )
          from (
            select md5(c.chat_id::text) as recipient,
                   row_number() over (order by c.created_at, c.chat_id) as n
            from public.telegram_escalation_chats c
            where c.direction_id = v_direction.id and c.level = g.level
          ) r
        ), '[]'::jsonb)
      )
      order by g.level
    )
    from generate_series(1, 3) as g(level)
    left join public.escalation_levels l on l.direction_id = v_direction.id and l.level = g.level
  );
end;
$$;

---------------------------------------------------------------- saving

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

-- Takes a recipient off one level only; the same chat on other levels stays.
create or replace function public.escalation_remove_recipient(
  p_direction_slug text,
  p_level smallint,
  p_recipient text,
  p_actor_role text,
  p_via_demo boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_name text;
  v_removed integer;
begin
  select * into v_direction from public.directions where slug = p_direction_slug and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  perform public.direction_assert_can_configure(v_direction, p_actor_role, p_via_demo);

  if p_level is null or p_level not between 1 and 3 then
    raise exception 'Ступень: от 1 до 3' using errcode = 'P0001';
  end if;

  delete from public.telegram_escalation_chats
  where direction_id = v_direction.id and level = p_level and md5(chat_id::text) = p_recipient;
  get diagnostics v_removed = row_count;
  if v_removed = 0 then
    raise exception 'Получатель не найден' using errcode = 'P0002';
  end if;

  select name into v_name from public.escalation_levels
  where direction_id = v_direction.id and level = p_level;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'settings_changed',
    format('Сообщения о просрочке: со ступени %s%s отключён получатель', p_level,
      coalesce(' «' || v_name || '»', '')),
    jsonb_build_object('role', p_actor_role, 'section', 'overdue_levels', 'level', p_level, 'removed', v_removed)
  );
end;
$$;

---------------------------------------------------------------- invites

-- As in 20261105150000_direction_settings.sql; an escalation invite must name its level.
drop function if exists public.telegram_create_invite(text, text, text, boolean);

create or replace function public.telegram_create_invite(
  p_direction_slug text,
  p_purpose text,
  p_actor_role text,
  p_via_demo boolean,
  p_level smallint default null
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
  if p_purpose = 'carrier' and v_direction.module <> 'waste_sites' then
    raise exception 'В этом направлении нет перевозчиков' using errcode = 'P0001';
  end if;
  if p_purpose = 'escalation' and (p_level is null or p_level not between 1 and 3) then
    raise exception 'Укажите ступень от 1 до 3' using errcode = 'P0001';
  end if;

  insert into public.telegram_invites (token, direction_id, purpose, level)
  values (v_token, v_direction.id, p_purpose, case when p_purpose = 'escalation' then p_level end);

  return v_token;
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
      else 'К боту подключён ответственный за эскалации'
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

---------------------------------------------------------------- digest

-- As in 20261129100000_demo_never_to_telegram.sql; recipients are level 1 only.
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
      select chat_id from public.telegram_escalation_chats where direction_id = v_direction.id and level = 1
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

------------------------------------------------------------------ grants

revoke all on function public.escalation_levels_seed_direction() from public, anon, authenticated;
revoke all on function public.escalation_get_levels(text) from public, anon, authenticated;
revoke all on function public.escalation_update_levels(text, jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public.escalation_remove_recipient(text, smallint, text, text, boolean) from public, anon, authenticated;
revoke all on function public.telegram_create_invite(text, text, text, boolean, smallint) from public, anon, authenticated;
revoke all on function public.telegram_accept_invite(text, bigint) from public, anon, authenticated;
revoke all on function public.direction_send_digests() from public, anon, authenticated;
grant execute on function public.escalation_get_levels(text) to service_role;
grant execute on function public.escalation_update_levels(text, jsonb, text, boolean) to service_role;
grant execute on function public.escalation_remove_recipient(text, smallint, text, text, boolean) to service_role;
grant execute on function public.telegram_create_invite(text, text, text, boolean, smallint) to service_role;
grant execute on function public.telegram_accept_invite(text, bigint) to service_role;
grant execute on function public.direction_send_digests() to service_role;
