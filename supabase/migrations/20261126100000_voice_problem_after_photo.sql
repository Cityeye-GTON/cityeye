-- Staff may attach a photo «после» when they resolve a district problem, as
-- the carriers do for a waste site. It is shown to residents: «Недавно
-- решено» on the home page, the resolved dot on the map, and the status page
-- of every appeal in the problem. Only photos from this project's own storage
-- are accepted, the same rule as for voice_appeals.photo_url. Optional: a
-- problem can still be resolved without a photo.

alter table public.voice_problems add column if not exists after_photo_url text;

alter table public.voice_problems drop constraint if exists voice_problems_after_photo_url_check;
alter table public.voice_problems
  add constraint voice_problems_after_photo_url_check check (
    after_photo_url is null
    or after_photo_url ~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$'
  );

-- The resolve function gets an optional trailing photo. Current callers
-- (named arguments, four of them) keep working through the default.
drop function if exists public.voice_resolve_problem(uuid, text, text, boolean);

create or replace function public.voice_resolve_problem(
  p_problem_id uuid,
  p_note text,
  p_actor_role text,
  p_via_demo boolean,
  p_after_photo_url text default null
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
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_photo text := nullif(btrim(coalesce(p_after_photo_url, '')), '');
  v_notified integer;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('service', 'akimat') then
    raise exception 'Закрыть проблему может служба или акимат' using errcode = '42501';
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
  if v_note = '' then
    raise exception 'Опишите, что сделано' using errcode = 'P0001';
  end if;
  if v_photo is not null
     and v_photo !~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$' then
    raise exception 'Фото должно быть загружено в хранилище CityEye' using errcode = '22023';
  end if;

  update public.voice_problems
  set status = 'resolved', resolved_at = now(), resolution_note = v_note,
      after_photo_url = v_photo
  where id = p_problem_id;

  select * into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_resolved',
    format('Системная проблема «%s» закрыта', v_topic.name),
    'voice_problem', p_problem_id,
    jsonb_build_object('role', p_actor_role)
      || case when v_photo is not null then jsonb_build_object('after_photo_url', v_photo) else '{}'::jsonb end
  );

  -- Someone with several appeals in this problem hears about it once.
  with told as (
    delete from public.voice_appeal_watchers w
    using public.voice_appeals a
    where a.id = w.appeal_id and a.problem_id = p_problem_id
    returning w.chat_id
  )
  insert into public.telegram_outbox (chat_id, body)
  select
    c.chat_id,
    case
      when s.lang = 'kk' then format(
        'Сіз хабарлаған «%s» мәселесі шешілді. Не істелді: %s',
        coalesce(v_topic.name_kk, v_topic.name), v_note
      )
      else format('Проблему «%s», о которой вы сообщали, решили. Что сделано: %s', v_topic.name, v_note)
    end
  from (select distinct chat_id from told) c
  left join public.telegram_sessions s on s.chat_id = c.chat_id;

  get diagnostics v_notified = row_count;

  if v_notified > 0 then
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_problem.direction_id, 'problem_resolved_notifies',
      format('Проблема «%s» решена: жителям отправлено сообщение', v_topic.name),
      'voice_problem', p_problem_id, jsonb_build_object('recipients', v_notified)
    );
  end if;

  return jsonb_build_object('status', 'resolved', 'notified', v_notified);
end;
$$;

revoke all on function public.voice_resolve_problem(uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.voice_resolve_problem(uuid, text, text, boolean, text) to service_role;

-- The status page shows the photo «после» for a resolved district problem
-- too, not only for a waste task. Otherwise unchanged from
-- 20261125100500_ticket_reopened_with_active_task.sql; create or replace keeps
-- its grants (service_role only).
create or replace function public.ticket_details(p_ticket public.public_tickets)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appeal public.voice_appeals%rowtype;
  v_problem public.voice_problems%rowtype;
  v_report public.waste_status_reports%rowtype;
  v_task public.waste_tasks%rowtype;
  v_received timestamptz;
  v_service text;
  v_due_at timestamptz;
  v_photo_after text;
  v_resolved_at timestamptz;
  v_entity_type text;
  v_entity_id uuid;
  -- Each raw step: stage, at, note, and ord for steps at the same moment.
  v_raw jsonb := '[]'::jsonb;
  v_steps jsonb;
  v_stage text;
  v_updated_at timestamptz;
  -- «Нет» kept while the task stays done (the site had a newer task in work).
  v_unsolved boolean := false;
begin
  if p_ticket.kind = 'voice_appeal' then
    select * into v_appeal from public.voice_appeals where id = p_ticket.ref_id;
    if not found then
      return null;
    end if;
    v_received := v_appeal.created_at;
    v_raw := v_raw || jsonb_build_object('stage', 'received', 'at', v_received, 'ord', 1);

    if v_appeal.problem_id is not null then
      select * into v_problem from public.voice_problems where id = v_appeal.problem_id;
      v_entity_type := 'voice_problem';
      v_entity_id := v_problem.id;
      v_due_at := v_problem.due_at;
      select name into v_service from public.voice_services where id = v_problem.service_id;

      v_raw := v_raw || jsonb_build_object('stage', 'grouped', 'at', greatest(v_received, v_problem.created_at), 'ord', 2);
      if v_problem.service_id is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'assigned', 'at', greatest(v_received, v_problem.created_at), 'ord', 3);
      end if;
      if v_problem.in_progress_at is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'in_progress', 'at', greatest(v_received, v_problem.in_progress_at), 'ord', 4);
      end if;
      -- What the service or akimat wrote. Leader instructions are internal.
      v_raw := v_raw || coalesce((
        select jsonb_agg(jsonb_build_object('stage', 'in_progress', 'at', u.created_at, 'note', u.note, 'ord', 5))
        from public.voice_problem_updates u
        where u.problem_id = v_problem.id
          and u.author_role in ('service', 'akimat')
          and u.note is not null
          and u.note not like 'Поручение руководства:%'
          and u.created_at >= v_received
      ), '[]'::jsonb);

      if v_problem.status = 'resolved' then
        v_resolved_at := v_problem.resolved_at;
        v_photo_after := v_problem.after_photo_url;
        v_raw := v_raw || jsonb_build_object(
          'stage', 'resolved', 'at', v_problem.resolved_at, 'note', v_problem.resolution_note, 'ord', 6);
      elsif v_problem.status = 'dismissed' then
        -- Closed after a check without works; the reason stays with staff.
        v_raw := v_raw || jsonb_build_object(
          'stage', 'closed', 'at', v_problem.dismissed_at,
          'note', 'Закрыто после проверки: работы не требуются', 'ord', 6);
      end if;
    end if;

  elsif p_ticket.kind = 'waste_report' then
    select * into v_report from public.waste_status_reports where id = p_ticket.ref_id;
    if not found then
      return null;
    end if;
    v_received := v_report.created_at;
    v_raw := v_raw || jsonb_build_object('stage', 'received', 'at', v_received, 'ord', 1);

    -- The task the report went into: the one that was open at that moment,
    -- or the one the report created.
    select * into v_task
    from public.waste_tasks t
    where t.site_id = v_report.site_id
      and t.created_at <= v_report.created_at
      and (t.closed_at is null or t.closed_at >= v_report.created_at)
    order by t.created_at desc
    limit 1;

    if found then
      v_entity_type := 'waste_task';
      v_entity_id := v_task.id;
      v_due_at := v_task.due_at;
      -- No company name on a public page.
      v_service := 'Перевозчик';

      if v_task.created_at < v_report.created_at then
        v_raw := v_raw || jsonb_build_object('stage', 'grouped', 'at', v_received, 'ord', 2);
      end if;
      v_raw := v_raw || jsonb_build_object('stage', 'assigned', 'at', greatest(v_received, v_task.created_at), 'ord', 3);
      if v_task.accepted_at is not null then
        v_raw := v_raw || jsonb_build_object('stage', 'in_progress', 'at', greatest(v_received, v_task.accepted_at), 'ord', 4);
      end if;
      if v_task.after_photo_at is not null then
        v_raw := v_raw || jsonb_build_object(
          'stage', 'in_progress', 'at', greatest(v_received, v_task.after_photo_at),
          'note', 'Фото после уборки получено, идёт проверка', 'ord', 5);
      end if;
      if v_task.status = 'done' then
        v_resolved_at := v_task.closed_at;
        v_photo_after := v_task.after_photo_url;
        v_raw := v_raw || jsonb_build_object('stage', 'resolved', 'at', v_task.closed_at, 'ord', 6);
      end if;
    end if;
  else
    return null;
  end if;

  -- Earlier «решено» that a resident answered «Нет» to, from the log.
  if v_entity_id is not null then
    v_raw := v_raw || coalesce((
      select jsonb_agg(x.step)
      from (
        select jsonb_build_object(
          'stage', 'resolved', 'at', l.details -> 'resolved_at',
          'note', l.details -> 'resolution_note', 'ord', 6) as step
        from public.automation_log l
        where l.entity_id = v_entity_id and l.entity_type = v_entity_type and l.rule = 'resident_reopened'
          and l.details ->> 'resolved_at' is not null
          and (l.details ->> 'resolved_at')::timestamptz >= v_received
        union all
        select jsonb_build_object(
          'stage', 'reopened', 'at', l.created_at,
          'note', 'Житель сообщил, что не решено. Возвращено в работу', 'ord', 7)
        from public.automation_log l
        where l.entity_id = v_entity_id and l.entity_type = v_entity_type and l.rule = 'resident_reopened'
          and l.created_at >= v_received
      ) x
    ), '[]'::jsonb);
  end if;

  -- «Нет» to a done waste task while the site already had a newer task in work:
  -- the old task is not reopened, so show the answer here. Only if the closing
  -- is not later than the answer (a later «решено» wins). A normal reopen
  -- clears the done state and logs 'resident_reopened' for this code, so it
  -- never gets this second 'reopened' step.
  if v_entity_type = 'waste_task' and v_resolved_at is not null
     and p_ticket.confirm_answer = false and p_ticket.reopened_at is not null
     and v_resolved_at <= p_ticket.reopened_at
     and not exists (
       select 1 from public.automation_log l
       where l.entity_id = v_entity_id and l.entity_type = 'waste_task'
         and l.rule = 'resident_reopened' and l.details ->> 'code' = p_ticket.code
     ) then
    v_unsolved := true;
    v_due_at := null; -- the old task's deadline no longer applies
    v_raw := v_raw || jsonb_build_object(
      'stage', 'reopened', 'at', p_ticket.reopened_at,
      'note', 'Ваш ответ учтён. На площадке уже есть новое задание в работе.', 'ord', 7);
  end if;

  select
    jsonb_agg(
      jsonb_build_object('stage', e ->> 'stage', 'at', e -> 'at', 'note', coalesce(e -> 'note', 'null'::jsonb))
      order by (e ->> 'at')::timestamptz, (e ->> 'ord')::integer
    ),
    max((e ->> 'at')::timestamptz)
  into v_steps, v_updated_at
  from jsonb_array_elements(v_raw) e
  where e ->> 'at' is not null;

  select e ->> 'stage' into v_stage
  from jsonb_array_elements(v_raw) e
  where e ->> 'at' is not null
  order by (e ->> 'at')::timestamptz desc, (e ->> 'ord')::integer desc
  limit 1;

  -- The source of truth wins over the history if they ever disagree.
  if v_unsolved then
    v_stage := 'reopened';
  elsif v_resolved_at is not null then
    v_stage := 'resolved';
  elsif v_problem.status = 'dismissed' then
    v_stage := 'closed';
  elsif v_stage in ('resolved', 'closed') then
    v_stage := 'in_progress';
  end if;

  return jsonb_build_object(
    'stage', v_stage,
    'steps', coalesce(v_steps, '[]'::jsonb),
    'service', v_service,
    'due_at', v_due_at,
    'photo_after', v_photo_after,
    'can_confirm', v_resolved_at is not null
      and not v_unsolved
      and p_ticket.confirm_answer is null
      and v_resolved_at >= now() - interval '30 days',
    'updated_at', v_updated_at,
    'entity_type', v_entity_type,
    'entity_id', v_entity_id
  );
end;
$$;
