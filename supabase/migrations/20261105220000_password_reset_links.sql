-- A forgotten password: the akimat makes a one-time link, the same way as an
-- invitation, so this doesn't depend on email either.
--
-- A link like this gives access to the account, so the akimat of one direction can
-- only make one for someone who works solely in directions where they are akimat too.
-- Otherwise it would be a way into a direction they have no rights in.

alter table public.direction_invites
  add column if not exists purpose text not null default 'join'
  check (purpose in ('join', 'reset'));

create or replace function public.direction_create_reset(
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
  v_email text;
  v_role text;
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_invite public.direction_invites%rowtype;
begin
  v_direction := public.direction_lock_for_members(p_direction_slug, p_actor_role, p_via_demo);

  select m.role, p.email into v_role, v_email
  from public.direction_members m
  join public.profiles p on p.id = m.user_id
  where m.direction_id = v_direction.id and m.user_id = p_user_id;
  if not found then
    raise exception 'Сотрудник не найден' using errcode = 'P0002';
  end if;

  -- Null actor: the owner's command line, which already holds the service key.
  if p_actor_user_id is not null and exists (
    select 1 from public.direction_members other
    where other.user_id = p_user_id
      and not exists (
        select 1 from public.direction_members mine
        where mine.user_id = p_actor_user_id
          and mine.direction_id = other.direction_id
          and mine.role = 'akimat'
      )
  ) then
    raise exception 'Этот сотрудник работает и в другом направлении. Пароль может сбросить акимат всех его направлений.'
      using errcode = '42501';
  end if;

  update public.direction_invites
  set revoked_at = now()
  where email = v_email and purpose = 'reset' and used_at is null and revoked_at is null;

  insert into public.direction_invites (direction_id, token_hash, email, role, created_by, purpose, expires_at)
  values (
    v_direction.id, public.direction_invite_hash(v_token), v_email, v_role, p_actor_user_id,
    'reset', now() + interval '24 hours'
  )
  returning * into v_invite;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
  values (
    v_direction.id, false, 'member_changed', 'Создана ссылка для смены пароля сотрудника',
    jsonb_build_object('invite_id', v_invite.id, 'user_id', p_user_id, 'actor_user_id', p_actor_user_id)
  );

  return jsonb_build_object('id', v_invite.id, 'token', v_token, 'expires_at', v_invite.expires_at);
end;
$$;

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
    'purpose', v_invite.purpose,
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

  -- A reset changes only the password, which the server has already done.
  if v_invite.purpose = 'reset' then
    update public.direction_invites set used_at = now() where id = v_invite.id;

    insert into public.automation_log (direction_id, is_automatic, rule, summary, details)
    values (
      v_invite.direction_id, false, 'member_changed', 'Сотрудник сменил пароль по ссылке',
      jsonb_build_object('invite_id', v_invite.id, 'user_id', p_user_id)
    );
    return jsonb_build_object('slug', v_slug);
  end if;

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

revoke all on function public.direction_create_reset(text, uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.direction_create_reset(text, uuid, text, uuid, boolean) to service_role;
