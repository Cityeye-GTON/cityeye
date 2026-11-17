-- «Руководство»: the akim of the region and deputies, in both pilots.
-- They see everything staff see and give instructions on problems; they do not
-- close problems or tasks themselves: that stays with services and the akimat.

-- 1. The role exists in both directions, so invitations and role changes accept it.
create or replace function public.direction_role_label(p_module text, p_role text)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select label
  from (values
    ('waste_sites', 'inspector', 'Инспектор'),
    ('waste_sites', 'carrier', 'Перевозчик'),
    ('waste_sites', 'akimat', 'Акимат'),
    ('waste_sites', 'leader', 'Руководство'),
    ('district_voice', 'operator', 'Оператор'),
    ('district_voice', 'service', 'Служба'),
    ('district_voice', 'akimat', 'Акимат'),
    ('district_voice', 'leader', 'Руководство')
  ) as r(module, role, label)
  where r.module = p_module and r.role = p_role;
$function$;

-- 2. An instruction on a systemic problem: a note in its progress, an optional
-- new deadline, a line in the journal and a message to the services' Telegram.
create or replace function public.voice_leader_instruction(
  p_problem_id uuid,
  p_note text,
  p_due_at timestamptz,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_problem public.voice_problems%rowtype;
  v_topic text;
  v_demo_enabled boolean;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), '');
  v_old_due timestamptz;
begin
  if p_actor_role not in ('leader', 'akimat') then
    raise exception 'Давать поручения может руководство или акимат' using errcode = '42501';
  end if;
  if v_note is null then
    raise exception 'Напишите поручение' using errcode = 'P0001';
  end if;

  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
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
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'Новый срок должен быть в будущем' using errcode = 'P0001';
  end if;

  v_old_due := v_problem.due_at;
  if p_due_at is not null then
    update public.voice_problems set due_at = p_due_at where id = p_problem_id;
  end if;

  insert into public.voice_problem_updates (problem_id, note, started, author_role)
  values (
    p_problem_id,
    'Поручение руководства: ' || v_note
      || case when p_due_at is not null
           then format(' (новый срок: %s)', to_char(p_due_at at time zone 'Asia/Almaty', 'DD.MM.YYYY'))
           else '' end,
    false,
    p_actor_role
  );

  select name into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'leader_instruction',
    format('Поручение руководства по проблеме «%s»', v_topic),
    'voice_problem', p_problem_id,
    jsonb_build_object('role', p_actor_role, 'note', v_note, 'old_due_at', v_old_due, 'due_at', p_due_at)
  );

  insert into public.telegram_outbox (chat_id, body)
  select distinct c.chat_id,
    format(E'Поручение руководства: %s\n%s', v_topic, v_note)
  from public.direction_members m
  join public.telegram_user_chats c on c.user_id = m.user_id
  where m.direction_id = v_problem.direction_id and m.role in ('service', 'akimat')
    and not v_problem.is_demo;

  return jsonb_build_object('problem_id', p_problem_id, 'due_at', coalesce(p_due_at, v_old_due));
end;
$function$;

revoke all on function public.voice_leader_instruction(uuid, text, timestamptz, text, boolean) from public, anon, authenticated;
grant execute on function public.voice_leader_instruction(uuid, text, timestamptz, text, boolean) to service_role;

-- 3. The morning digest and the forecasts reach the leadership too. Only the
-- list of recipients changes, so the functions are rewritten from their own text.
do $migration$
declare
  v_fn text;
  v_def text;
begin
  foreach v_fn in array array['public.direction_send_digests', 'public.direction_send_forecasts'] loop
    v_def := pg_get_functiondef(v_fn::regproc);
    if position($q$m.role in ('akimat', 'inspector')$q$ in v_def) = 0 then
      raise exception 'Recipients not found in %', v_fn;
    end if;
    execute replace(
      v_def,
      $q$m.role in ('akimat', 'inspector')$q$,
      $q$m.role in ('akimat', 'inspector', 'leader')$q$
    );
  end loop;
end;
$migration$;
