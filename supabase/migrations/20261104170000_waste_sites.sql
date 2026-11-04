-- Waste sites direction: sites, human status reports, carrier tasks and the
-- journal of automatic actions. Rules live here so a status, its task and the
-- journal entry commit together, and deadlines run without any app server.
--
-- All writes go through the functions below. Tables are read-only for clients.

create table if not exists public.waste_sites (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  code text not null,
  address text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  container_count integer not null default 1 check (container_count >= 0),
  is_active boolean not null default true,
  is_demo boolean not null default false,
  current_status text check (current_status in ('clean', 'full', 'overflowing')),
  status_at timestamptz,
  status_photo_url text,
  stale_logged_at timestamptz,
  created_at timestamptz not null default now(),
  unique (direction_id, code)
);

create unique index if not exists waste_sites_direction_address_idx
  on public.waste_sites (direction_id, lower(address));

create table if not exists public.waste_status_reports (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.waste_sites (id) on delete cascade,
  status text not null check (status in ('clean', 'full', 'overflowing')),
  reporter_role text not null check (reporter_role in ('resident', 'inspector', 'carrier', 'akimat')),
  photo_url text not null,
  created_at timestamptz not null default now()
);

create index if not exists waste_status_reports_site_idx
  on public.waste_status_reports (site_id, created_at desc);

create table if not exists public.waste_tasks (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.waste_sites (id) on delete cascade,
  -- open -> needs_review or done; needs_review -> done or back to open
  status text not null default 'open' check (status in ('open', 'needs_review', 'done')),
  before_photo_url text not null,
  after_photo_url text,
  report_count integer not null default 1,
  due_at timestamptz not null,
  escalated_at timestamptz,
  photo_check text check (photo_check in ('match', 'mismatch', 'doubt', 'unavailable')),
  photo_check_note text,
  review_note text,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- A site never has two active tasks: repeat reports join the existing one.
create unique index if not exists waste_tasks_one_active_per_site_idx
  on public.waste_tasks (site_id)
  where status <> 'done';

create index if not exists waste_tasks_overdue_idx
  on public.waste_tasks (due_at)
  where status <> 'done' and escalated_at is null;

create table if not exists public.automation_log (
  id bigint generated always as identity primary key,
  direction_id uuid references public.directions (id) on delete cascade,
  created_at timestamptz not null default now(),
  is_automatic boolean not null default true,
  rule text not null,
  summary text not null,
  entity_type text,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb
);

create index if not exists automation_log_direction_idx
  on public.automation_log (direction_id, created_at desc);

alter table public.waste_sites enable row level security;
alter table public.waste_status_reports enable row level security;
alter table public.waste_tasks enable row level security;
alter table public.automation_log enable row level security;

-- Supabase grants new tables to anon by default, including TRUNCATE.
revoke all on public.waste_sites, public.waste_status_reports, public.waste_tasks, public.automation_log
  from anon, authenticated;
grant select on public.waste_sites, public.waste_status_reports, public.waste_tasks, public.automation_log
  to anon, authenticated;

-- None of these tables hold personal data.
drop policy if exists "Public read" on public.waste_sites;
create policy "Public read" on public.waste_sites for select to anon, authenticated using (true);
drop policy if exists "Public read" on public.waste_status_reports;
create policy "Public read" on public.waste_status_reports for select to anon, authenticated using (true);
drop policy if exists "Public read" on public.waste_tasks;
create policy "Public read" on public.waste_tasks for select to anon, authenticated using (true);
drop policy if exists "Public read" on public.automation_log;
create policy "Public read" on public.automation_log for select to anon, authenticated using (true);

-- Turning this off for a direction ends all no-account staff actions in it.
update public.directions
set settings = settings || '{"demo_enabled": true}'::jsonb
where slug = 'waste-konaev';

-- Who is acting. Accounts get their role from the profile. Without an account
-- a staff role is honoured only on demo sites of a direction with demo enabled;
-- everyone else is a resident.
create or replace function public.waste_actor_role(
  p_direction_id uuid,
  p_is_demo boolean,
  p_demo_role text
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_demo_enabled boolean;
begin
  if auth.uid() is not null then
    select * into v_profile from public.profiles where id = auth.uid();
    if v_profile.status = 'active' and v_profile.role = 'government' then
      return 'inspector';
    elsif v_profile.status = 'active' and v_profile.role = 'business' then
      return 'carrier';
    end if;
    return 'resident';
  end if;

  select coalesce((settings ->> 'demo_enabled')::boolean, false)
  into v_demo_enabled
  from public.directions
  where id = p_direction_id;

  if p_is_demo and v_demo_enabled and p_demo_role in ('inspector', 'carrier', 'akimat') then
    return p_demo_role;
  end if;

  return 'resident';
end;
$$;

create or replace function public.waste_require_photo(p_url text, p_label text)
returns void
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_url is null or p_url !~ '/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$' then
    raise exception 'Нужно фото %', p_label using errcode = 'P0001';
  end if;
end;
$$;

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
begin
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url)
  values (p_site_id, p_status, p_role, p_photo_url)
  returning id into v_report_id;

  update public.waste_sites
  set current_status = p_status,
      status_at = now(),
      status_photo_url = p_photo_url,
      stale_logged_at = null
  where id = p_site_id;

  return v_report_id;
end;
$$;

-- A person reports a status with a photo. Rule: "overflowing" creates a task
-- for the carrier with the direction's deadline, or joins the active one.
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

-- Closing always requires an "after" photo. The photo check only routes the
-- task: a clear match closes it as the carrier asked, anything else (including
-- a check that could not run) goes to an employee.
create or replace function public.waste_close_task(
  p_task_id uuid,
  p_after_photo_url text,
  p_photo_check text,
  p_photo_check_note text default null,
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
  if v_role = 'resident' then
    raise exception 'Закрыть задание может перевозчик или сотрудник' using errcode = '42501';
  end if;
  if v_task.status <> 'open' then
    raise exception 'Задание уже не открыто' using errcode = 'P0001';
  end if;
  perform public.waste_require_photo(p_after_photo_url, '«после»');
  if p_photo_check not in ('match', 'mismatch', 'doubt', 'unavailable') then
    raise exception 'Неизвестный результат проверки' using errcode = 'P0001';
  end if;

  v_status := case when p_photo_check = 'match' then 'done' else 'needs_review' end;

  update public.waste_tasks
  set status = v_status,
      after_photo_url = p_after_photo_url,
      photo_check = p_photo_check,
      photo_check_note = left(p_photo_check_note, 500),
      closed_at = case when v_status = 'done' then now() end
  where id = p_task_id;

  if v_status = 'done' then
    perform public.waste_apply_status(v_task.site_id, 'clean', p_after_photo_url, v_role);
  end if;

  insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
  values (
    v_site.direction_id,
    'photo_check_routes_task',
    case
      when v_status = 'done' then format('Площадка %s: фото «после» принято, задание закрыто', v_site.code)
      else format('Площадка %s: задание передано на ручную проверку', v_site.code)
    end,
    'waste_task',
    p_task_id,
    jsonb_build_object('photo_check', p_photo_check, 'closed_by_role', v_role)
  );

  return jsonb_build_object('status', v_status, 'photo_check', p_photo_check);
end;
$$;

-- An employee decides on a task sent to manual review.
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
      closed_at = case when p_approve then now() end
  where id = p_task_id;

  if p_approve then
    perform public.waste_apply_status(v_task.site_id, 'clean', v_task.after_photo_url, v_role);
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

-- Import a list of sites. Rows are matched by address, so re-importing an
-- updated list changes existing sites instead of duplicating them.
create or replace function public.waste_import_sites(
  p_direction_slug text,
  p_rows jsonb,
  p_demo_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_is_demo boolean := auth.uid() is null;
  v_role text;
  v_row jsonb;
  v_next integer;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_address text;
begin
  select * into v_direction
  from public.directions
  where slug = p_direction_slug and module = 'waste_sites' and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;

  v_role := public.waste_actor_role(v_direction.id, v_is_demo, p_demo_role);
  if v_role not in ('inspector', 'akimat') then
    raise exception 'Импортировать может только сотрудник' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 2000 then
    raise exception 'В списке должно быть от 1 до 2000 строк' using errcode = 'P0001';
  end if;

  -- Serialize imports per direction so generated codes can't collide.
  perform pg_advisory_xact_lock(hashtext('waste_import:' || v_direction.id::text));

  select coalesce(max(substring(code from '[0-9]+$')::integer), 0)
  into v_next
  from public.waste_sites
  where direction_id = v_direction.id;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_address := btrim(v_row ->> 'address');

    update public.waste_sites
    set lat = (v_row ->> 'lat')::double precision,
        lng = (v_row ->> 'lng')::double precision,
        container_count = coalesce((v_row ->> 'container_count')::integer, container_count),
        is_active = true
    where direction_id = v_direction.id and lower(address) = lower(v_address);

    if found then
      v_updated := v_updated + 1;
    else
      v_next := v_next + 1;
      insert into public.waste_sites (direction_id, code, address, lat, lng, container_count, is_demo)
      values (
        v_direction.id,
        'S-' || lpad(v_next::text, 4, '0'),
        v_address,
        (v_row ->> 'lat')::double precision,
        (v_row ->> 'lng')::double precision,
        coalesce((v_row ->> 'container_count')::integer, 1),
        v_is_demo
      );
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id,
    false,
    'sites_import',
    format('Импорт площадок: добавлено %s, обновлено %s', v_inserted, v_updated),
    jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'role', v_role)
  );

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated);
end;
$$;

-- Time-based rules, run by pg_cron. Safe to run repeatedly: each site and task
-- is logged once per occurrence.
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
    select t.id, t.due_at, s.id as site_id, s.code, s.address, s.direction_id
    from public.waste_tasks t
    join public.waste_sites s on s.id = t.site_id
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

    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_row.direction_id,
      'task_overdue_escalates',
      format('Площадка %s: срок вывоза прошёл, эскалация в акимат', v_row.code),
      'waste_task',
      v_row.id,
      jsonb_build_object('due_at', v_row.due_at)
    );
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('stale', v_stale, 'escalated', v_escalated);
end;
$$;

revoke all on function public.waste_actor_role(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.waste_apply_status(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.waste_run_rules() from public, anon, authenticated;
revoke all on function public.waste_require_photo(text, text) from public, anon, authenticated;

revoke all on function public.waste_submit_status(uuid, text, text, text) from public;
revoke all on function public.waste_close_task(uuid, text, text, text, text) from public;
revoke all on function public.waste_review_task(uuid, boolean, text, text) from public;
revoke all on function public.waste_import_sites(text, jsonb, text) from public;
grant execute on function public.waste_submit_status(uuid, text, text, text) to anon, authenticated;
grant execute on function public.waste_close_task(uuid, text, text, text, text) to anon, authenticated;
grant execute on function public.waste_review_task(uuid, boolean, text, text) to anon, authenticated;
grant execute on function public.waste_import_sites(text, jsonb, text) to anon, authenticated;

create extension if not exists pg_cron;

select cron.schedule('waste-rules', '*/5 * * * *', 'select public.waste_run_rules()');
