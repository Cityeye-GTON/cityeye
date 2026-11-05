-- Staff join by a one-time link from the akimat, instead of registering themselves.
-- The link can be sent any way, so nothing here depends on email delivery. Only a
-- hash of the token is stored: reading this table doesn't give anyone a working link.

create table if not exists public.direction_invites (
  id uuid primary key default gen_random_uuid(),
  direction_id uuid not null references public.directions (id) on delete cascade,
  token_hash text not null unique,
  email text not null,
  role text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists direction_invites_pending_idx
  on public.direction_invites (direction_id)
  where used_at is null and revoked_at is null;

alter table public.direction_invites enable row level security;
revoke all on public.direction_invites from anon, authenticated;
grant all on public.direction_invites to service_role;

create or replace function public.direction_invite_hash(p_token text)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

create or replace function public.direction_create_invite(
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
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_label text;
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_invite public.direction_invites%rowtype;
begin
  v_direction := public.direction_lock_for_members(p_direction_slug, p_actor_role, p_via_demo);

  v_label := public.direction_role_label(v_direction.module, p_role);
  if v_label is null then
    raise exception 'В этом направлении нет такой роли' using errcode = 'P0001';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then
    raise exception 'Проверьте почту' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.direction_members m
    join public.profiles p on p.id = m.user_id
    where m.direction_id = v_direction.id and p.email = v_email
  ) then
    raise exception 'Этот человек уже работает в направлении. Роль можно сменить в списке.'
      using errcode = 'P0001';
  end if;

  -- A new link replaces an unused one, so an old message can't be used later.
  update public.direction_invites
  set revoked_at = now()
  where direction_id = v_direction.id and email = v_email
    and used_at is null and revoked_at is null;

  insert into public.direction_invites (direction_id, token_hash, email, role, created_by)
  values (v_direction.id, public.direction_invite_hash(v_token), v_email, p_role, p_actor_user_id)
  returning * into v_invite;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'member_changed',
    format('Создано приглашение сотруднику: роль «%s»', v_label),
    jsonb_build_object('invite_id', v_invite.id, 'role', p_role, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('id', v_invite.id, 'token', v_token, 'expires_at', v_invite.expires_at);
end;
$$;

create or replace function public.direction_revoke_invite(
  p_direction_slug text,
  p_invite_id uuid,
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
begin
  v_direction := public.direction_lock_for_members(p_direction_slug, p_actor_role, p_via_demo);

  update public.direction_invites
  set revoked_at = now()
  where id = p_invite_id and direction_id = v_direction.id
    and used_at is null and revoked_at is null;
  if not found then
    raise exception 'Приглашение не найдено' using errcode = 'P0002';
  end if;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'member_changed', 'Приглашение сотруднику отозвано',
    jsonb_build_object('invite_id', p_invite_id, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('revoked', true);
end;
$$;

-- What the invitation page shows. Null when the link can't be used.
create or replace function public.direction_read_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_invite public.direction_invites%rowtype;
  v_direction public.directions%rowtype;
  v_user auth.users%rowtype;
begin
  select * into v_invite from public.direction_invites
  where token_hash = public.direction_invite_hash(p_token)
    and used_at is null and revoked_at is null and expires_at > now();
  if not found then
    return null;
  end if;

  select * into v_direction from public.directions where id = v_invite.direction_id;
  select * into v_user from auth.users where lower(email) = v_invite.email limit 1;

  return jsonb_build_object(
    'email', v_invite.email,
    'role', v_invite.role,
    'expires_at', v_invite.expires_at,
    'direction', jsonb_build_object(
      'slug', v_direction.slug,
      'module', v_direction.module,
      'name', v_direction.name,
      'name_kk', v_direction.name_kk,
      'region', v_direction.region,
      'region_kk', v_direction.region_kk
    ),
    'user_id', v_user.id,
    'confirmed', v_user.email_confirmed_at is not null
  );
end;
$$;

-- Runs once the account is sure to exist. The row lock makes the link one-time.
create or replace function public.direction_accept_invite(p_token text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.direction_invites%rowtype;
  v_slug text;
  v_module text;
  v_old text;
  v_status text;
  v_email text;
begin
  select * into v_invite from public.direction_invites
  where token_hash = public.direction_invite_hash(p_token)
  for update;
  if not found or v_invite.used_at is not null or v_invite.revoked_at is not null
     or v_invite.expires_at <= now() then
    raise exception 'Ссылка недействительна: она уже использована, отозвана или устарела.'
      using errcode = 'P0001';
  end if;

  select status, email into v_status, v_email from public.profiles where id = p_user_id;
  if v_email is distinct from v_invite.email then
    raise exception 'Приглашение выдано на другую почту' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'Этот аккаунт не активен' using errcode = '42501';
  end if;

  select slug, module into v_slug, v_module from public.directions where id = v_invite.direction_id;

  perform pg_advisory_xact_lock(hashtext('direction_members:' || v_invite.direction_id::text));
  select role into v_old from public.direction_members
  where direction_id = v_invite.direction_id and user_id = p_user_id;
  if v_old = 'akimat' and v_invite.role <> 'akimat' then
    perform public.direction_assert_keeps_akimat(v_invite.direction_id, p_user_id);
  end if;

  insert into public.direction_members (direction_id, user_id, role)
  values (v_invite.direction_id, p_user_id, v_invite.role)
  on conflict (direction_id, user_id) do update set role = excluded.role;

  update public.direction_invites set used_at = now() where id = v_invite.id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_invite.direction_id, false, 'member_changed',
    format('Сотрудник принял приглашение: роль «%s»', public.direction_role_label(v_module, v_invite.role)),
    jsonb_build_object('invite_id', v_invite.id, 'user_id', p_user_id, 'role', v_invite.role, 'old_role', v_old)
  );

  return jsonb_build_object('slug', v_slug);
end;
$$;

revoke all on function public.direction_invite_hash(text) from public, anon, authenticated;
revoke all on function public.direction_create_invite(text, text, text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.direction_revoke_invite(text, uuid, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.direction_read_invite(text) from public, anon, authenticated;
revoke all on function public.direction_accept_invite(text, uuid) from public, anon, authenticated;
grant execute on function public.direction_create_invite(text, text, text, text, uuid, boolean) to service_role;
grant execute on function public.direction_revoke_invite(text, uuid, text, uuid, boolean) to service_role;
grant execute on function public.direction_read_invite(text) to service_role;
grant execute on function public.direction_accept_invite(text, uuid) to service_role;
