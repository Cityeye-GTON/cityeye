-- Before this, anyone with an account could give themselves any role, because
-- the "own profile" policies allowed writing every column, role and status too.
-- Now a person can edit only their name and picture; the profile itself is
-- created by the server from what the account already says.

revoke insert, update on public.profiles from authenticated;
grant update (name, full_name, avatar, avatar_url) on public.profiles to authenticated;

drop policy if exists "Users can insert own profile" on public.profiles;

-- A company asking for a business account waits for approval instead of getting it.
create or replace function public.ensure_own_profile()
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user auth.users%rowtype;
  v_profile public.profiles%rowtype;
  v_metadata jsonb;
  v_business boolean;
  v_name text;
begin
  select * into v_user from auth.users where id = auth.uid();
  if not found then
    raise exception 'Нужно войти в аккаунт' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_user.id;
  if found then
    return v_profile;
  end if;

  v_metadata := coalesce(v_user.raw_user_meta_data, '{}'::jsonb);
  v_business := v_metadata ->> 'requested_role' = 'business';
  v_name := left(coalesce(
    nullif(btrim(case when v_business then coalesce(v_metadata ->> 'organization_name', v_metadata ->> 'company_name') end), ''),
    nullif(btrim(v_metadata ->> 'full_name'), ''),
    nullif(btrim(v_metadata ->> 'name'), ''),
    split_part(v_user.email, '@', 1)
  ), 200);

  insert into public.profiles (id, email, name, role, status)
  values (
    v_user.id,
    lower(v_user.email),
    v_name,
    case when v_business then 'business' else 'citizen' end,
    case when v_business then 'pending_approval' else 'active' end
  )
  on conflict (id) do nothing
  returning * into v_profile;

  if v_profile.id is null then
    select * into v_profile from public.profiles where id = v_user.id;
  end if;
  return v_profile;
end;
$$;

revoke all on function public.ensure_own_profile() from public, anon;
grant execute on function public.ensure_own_profile() to authenticated;
