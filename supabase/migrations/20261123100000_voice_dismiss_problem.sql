-- A person can dismiss a systemic problem that is not real: spam, a joke, or
-- appeals that only looked alike. The reason is required and goes to the log.
--
-- The appeals stay attached to the dismissed problem, so the systemic rule
-- (which counts appeals without a problem) does not count them again. New
-- appeals nearby can still form a new problem.

alter table public.voice_problems drop constraint if exists voice_problems_status_check;
alter table public.voice_problems
  add constraint voice_problems_status_check check (status in ('open', 'resolved', 'dismissed'));

alter table public.voice_problems add column if not exists dismissed_at timestamptz;
alter table public.voice_problems add column if not exists dismiss_reason text;

create or replace function public.voice_dismiss_problem(
  p_problem_id uuid,
  p_reason text,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_problem public.voice_problems%rowtype;
  v_topic public.voice_topics%rowtype;
  v_demo_enabled boolean;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('operator', 'akimat') then
    raise exception 'Отклонить проблему может оператор или акимат' using errcode = '42501';
  end if;
  if p_via_demo then
    select coalesce((settings ->> 'demo_enabled')::boolean, false) into v_demo_enabled
    from public.directions where id = v_problem.direction_id;
    if not (v_problem.is_demo and v_demo_enabled) then
      raise exception 'Демо-роль работает только с демо-данными' using errcode = '42501';
    end if;
  end if;
  if v_problem.status <> 'open' then
    raise exception 'Проблема уже закрыта' using errcode = 'P0001';
  end if;
  if length(v_reason) < 5 then
    raise exception 'Укажите причину' using errcode = 'P0001';
  end if;

  update public.voice_problems
  set status = 'dismissed', dismissed_at = now(), dismiss_reason = v_reason
  where id = p_problem_id;

  select * into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_dismissed',
    -- The summary is public; the reason is staff-only and stays in details.
    format('Системная проблема «%s» отклонена сотрудником', v_topic.name),
    'voice_problem', p_problem_id,
    jsonb_build_object('role', p_actor_role, 'reason', v_reason, 'appeal_count', v_problem.appeal_count)
  );

  return jsonb_build_object('status', 'dismissed');
end;
$$;

revoke all on function public.voice_dismiss_problem(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_dismiss_problem(uuid, text, text, boolean) to service_role;
