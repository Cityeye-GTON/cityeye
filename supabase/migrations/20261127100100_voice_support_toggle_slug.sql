-- «Поддержать проблему», second pass on voice_support_toggle:
--   * a closed problem (resolved or dismissed) now raises its own code,
--     P0011, instead of the generic P0001 that any RAISE uses;
--   * the result also says whether anything changed (`changed`) and which
--     direction the problem belongs to (`direction_slug`), so the API forgets
--     only that territory's remembered reports, and only when needed.
-- Limits and grants are unchanged.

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
  v_slug text;
  v_count integer;
  v_supported boolean;
  v_changed integer := 0;
begin
  if p_supporter_hash is null or p_supporter_hash !~ '^[0-9a-f]{64}$'
     or p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Неверный идентификатор' using errcode = '22023';
  end if;
  if p_on is null then
    raise exception 'Не указано действие' using errcode = '22023';
  end if;

  select p.status, d.slug into v_status, v_slug
  from public.voice_problems p
  join public.directions d on d.id = p.direction_id
  where p.id = p_problem_id
  for share of p;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;

  if p_on then
    if v_status <> 'open' then
      raise exception 'Проблема уже закрыта' using errcode = 'P0011';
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
      get diagnostics v_changed = row_count;
    end if;
    v_supported := true;
  else
    delete from public.voice_problem_supports
    where problem_id = p_problem_id and supporter_hash = p_supporter_hash;
    get diagnostics v_changed = row_count;
    v_supported := false;
  end if;

  select count(*) into v_count from public.voice_problem_supports where problem_id = p_problem_id;
  return jsonb_build_object(
    'support_count', v_count,
    'supported', v_supported,
    'changed', v_changed > 0,
    'direction_slug', v_slug
  );
end;
$$;

revoke all on function public.voice_support_toggle(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_support_toggle(uuid, text, text, boolean) to service_role;
