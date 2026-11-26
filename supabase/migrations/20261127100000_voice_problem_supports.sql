-- «Поддержать проблему»: a resident shows that a district problem matters to
-- them too. Only shown to residents and staff; it does not change the queue
-- or the deadlines. The API hashes the browser id (localStorage
-- `cityeye_supporter`) and the address before calling; raw values never reach
-- the database.
--
-- Limits:
--   * one support per browser per problem (primary key);
--   * one support per address per problem per 24 hours;
--   * at most 20 supports per address per rolling hour across all problems;
--   * open problems only (resolved or dismissed → P0001).
-- Removing a support deletes the row and does not count against the limits.

create table if not exists public.voice_problem_supports (
  problem_id uuid not null references public.voice_problems (id) on delete cascade,
  supporter_hash text not null check (supporter_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (problem_id, supporter_hash)
);

create index if not exists voice_problem_supports_ip_idx
  on public.voice_problem_supports (ip_hash, created_at);

alter table public.voice_problem_supports enable row level security;
revoke all on table public.voice_problem_supports from public, anon, authenticated;

create or replace function public.voice_support_toggle(
  p_problem_id uuid,
  p_supporter_hash text,
  p_ip_hash text,
  p_on boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_count integer;
  v_supported boolean;
begin
  if p_supporter_hash is null or p_supporter_hash !~ '^[0-9a-f]{64}$'
     or p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Неверный идентификатор' using errcode = '22023';
  end if;
  if p_on is null then
    raise exception 'Не указано действие' using errcode = '22023';
  end if;

  select status into v_status from public.voice_problems where id = p_problem_id for share;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;

  if p_on then
    if v_status <> 'open' then
      raise exception 'Проблема уже закрыта' using errcode = 'P0001';
    end if;

    -- One address at a time, so two parallel requests cannot both pass the limits.
    perform pg_advisory_xact_lock(hashtextextended('voice_support:' || p_ip_hash, 0));

    if not exists (
      select 1 from public.voice_problem_supports
      where problem_id = p_problem_id and supporter_hash = p_supporter_hash
    ) then
      if exists (
        select 1 from public.voice_problem_supports
        where problem_id = p_problem_id and ip_hash = p_ip_hash
          and created_at > now() - interval '24 hours'
      ) then
        raise exception 'С этого адреса проблему уже поддержали сегодня' using errcode = 'P0003';
      end if;
      if (select count(*) from public.voice_problem_supports
          where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 20 then
        raise exception 'Слишком много поддержек с этого адреса, попробуйте позже' using errcode = 'P0003';
      end if;

      insert into public.voice_problem_supports (problem_id, supporter_hash, ip_hash)
      values (p_problem_id, p_supporter_hash, p_ip_hash)
      on conflict (problem_id, supporter_hash) do nothing;
    end if;
    v_supported := true;
  else
    delete from public.voice_problem_supports
    where problem_id = p_problem_id and supporter_hash = p_supporter_hash;
    v_supported := false;
  end if;

  select count(*) into v_count from public.voice_problem_supports where problem_id = p_problem_id;
  return jsonb_build_object('support_count', v_count, 'supported', v_supported);
end;
$$;

create or replace function public.voice_support_counts(p_problem_ids uuid[])
returns table (problem_id uuid, support_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select s.problem_id, count(*)::integer
  from public.voice_problem_supports s
  where s.problem_id = any (coalesce(p_problem_ids, '{}'::uuid[]))
  group by s.problem_id;
$$;

revoke all on function public.voice_support_toggle(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_support_toggle(uuid, text, text, boolean) to service_role;
revoke all on function public.voice_support_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.voice_support_counts(uuid[]) to service_role;
