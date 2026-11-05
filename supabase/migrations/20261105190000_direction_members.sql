-- Who works in a direction, and in what role. A person's role now belongs to a
-- direction, not to the type of their account: a government account alone gives
-- no rights, and someone can be an operator in one direction and absent from another.
--
-- Only people with an account are listed. Demo roles can never change this table,
-- because a demo role is only a claim and anyone could promote themselves.

create table if not exists public.direction_members (
  direction_id uuid not null references public.directions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  primary key (direction_id, user_id)
);

create index if not exists direction_members_user_idx on public.direction_members (user_id);

alter table public.direction_members enable row level security;
revoke all on public.direction_members from anon, authenticated;
grant all on public.direction_members to service_role;

-- Waste rules ask this who is calling.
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
  v_role text;
  v_demo_enabled boolean;
begin
  if auth.uid() is not null then
    select m.role into v_role
    from public.direction_members m
    join public.profiles p on p.id = m.user_id
    where m.direction_id = p_direction_id and m.user_id = auth.uid() and p.status = 'active';
    return coalesce(v_role, 'resident');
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

create or replace function public.direction_role_label(p_module text, p_role text)
returns text
language sql
immutable
set search_path = public
as $$
  select label
  from (values
    ('waste_sites', 'inspector', 'Инспектор'),
    ('waste_sites', 'carrier', 'Перевозчик'),
    ('waste_sites', 'akimat', 'Акимат'),
    ('district_voice', 'operator', 'Оператор'),
    ('district_voice', 'service', 'Служба'),
    ('district_voice', 'akimat', 'Акимат')
  ) as r(module, role, label)
  where r.module = p_module and r.role = p_role;
$$;

create or replace function public.direction_lock_for_members(
  p_direction_slug text,
  p_actor_role text,
  p_via_demo boolean
)
returns public.directions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
begin
  if p_via_demo then
    raise exception 'Сотрудников можно менять только из аккаунта' using errcode = '42501';
  end if;
  select * into v_direction from public.directions where slug = p_direction_slug and is_active;
  if not found then
    raise exception 'Направление не найдено' using errcode = 'P0002';
  end if;
  if p_actor_role is distinct from 'akimat' then
    raise exception 'Сотрудников назначает акимат' using errcode = '42501';
  end if;
  -- Serialize per direction so two people can't remove the last two akimat accounts.
  perform pg_advisory_xact_lock(hashtext('direction_members:' || v_direction.id::text));
  return v_direction;
end;
$$;

create or replace function public.direction_assert_keeps_akimat(
  p_direction_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.direction_members
    where direction_id = p_direction_id and role = 'akimat' and user_id <> p_user_id
  ) then
    raise exception 'В направлении должен остаться хотя бы один сотрудник акимата' using errcode = 'P0001';
  end if;
end;
$$;

-- Add someone by email, or change their role. The log holds no names or emails,
-- because the log is shown to more people than this list is.
create or replace function public.direction_set_member(
  p_direction_slug text,
  p_email text,
  p_role text,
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
  v_direction public.directions%rowtype;
  v_profile public.profiles%rowtype;
  v_label text;
  v_old text;
begin
  v_direction := public.direction_lock_for_members(p_direction_slug, p_actor_role, p_via_demo);

  v_label := public.direction_role_label(v_direction.module, p_role);
  if v_label is null then
    raise exception 'В этом направлении нет такой роли' using errcode = 'P0001';
  end if;

  select * into v_profile from public.profiles where email = lower(btrim(coalesce(p_email, '')));
  if not found then
    raise exception 'Аккаунт с такой почтой не найден. Пусть человек сначала зарегистрируется и войдёт.'
      using errcode = 'P0001';
  end if;
  if v_profile.status <> 'active' then
    raise exception 'Этот аккаунт не активен' using errcode = 'P0001';
  end if;

  select role into v_old from public.direction_members
  where direction_id = v_direction.id and user_id = v_profile.id;

  if v_old = p_role then
    return jsonb_build_object('user_id', v_profile.id, 'role', p_role);
  end if;
  if v_old = 'akimat' then
    perform public.direction_assert_keeps_akimat(v_direction.id, v_profile.id);
  end if;

  insert into public.direction_members (direction_id, user_id, role)
  values (v_direction.id, v_profile.id, p_role)
  on conflict (direction_id, user_id) do update set role = excluded.role;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'member_changed',
    case
      when v_old is null then format('Добавлен сотрудник: роль «%s»', v_label)
      else format('Роль сотрудника изменена: «%s» → «%s»',
        public.direction_role_label(v_direction.module, v_old), v_label)
    end,
    jsonb_build_object('user_id', v_profile.id, 'role', p_role, 'old_role', v_old, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('user_id', v_profile.id, 'role', p_role);
end;
$$;

create or replace function public.direction_remove_member(
  p_direction_slug text,
  p_user_id uuid,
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
  v_direction public.directions%rowtype;
  v_old text;
begin
  v_direction := public.direction_lock_for_members(p_direction_slug, p_actor_role, p_via_demo);

  select role into v_old from public.direction_members
  where direction_id = v_direction.id and user_id = p_user_id;
  if not found then
    raise exception 'Сотрудник не найден' using errcode = 'P0002';
  end if;
  if v_old = 'akimat' then
    perform public.direction_assert_keeps_akimat(v_direction.id, p_user_id);
  end if;

  delete from public.direction_members
  where direction_id = v_direction.id and user_id = p_user_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'member_changed',
    format('Сотрудник убран из направления: роль «%s»', public.direction_role_label(v_direction.module, v_old)),
    jsonb_build_object('user_id', p_user_id, 'old_role', v_old, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('removed', true);
end;
$$;

revoke all on function public.direction_role_label(text, text) from public, anon, authenticated;
revoke all on function public.direction_lock_for_members(text, text, boolean) from public, anon, authenticated;
revoke all on function public.direction_assert_keeps_akimat(uuid, uuid) from public, anon, authenticated;
revoke all on function public.direction_set_member(text, text, text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.direction_remove_member(text, uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.direction_set_member(text, text, text, text, uuid, boolean) to service_role;
grant execute on function public.direction_remove_member(text, uuid, text, uuid, boolean) to service_role;
