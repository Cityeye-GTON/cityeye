-- Fixes after review of 20261203100000_voice_topic_review.sql.
--
-- 1. Appeals whose topic is still waiting for an operator stay out of the
--    «near systemic» hint, the topic trends and the daily forecast
--    (voice_near_systemic, voice_topic_trends: 20261105250000;
--    direction_send_forecasts: 20261129100000). Only a filter is added.
-- 2. voice_auto_confirm_topics handles each appeal on its own: one that fails
--    is logged (once a day) and stays pending; the others go on.
-- 3. voice_attach_appeal locks the appeal row before checking it.
-- 4. Auto-confirm leaves appeals of an inactive topic or direction pending.

create or replace function public.voice_attach_appeal(p_appeal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appeal public.voice_appeals%rowtype;
  v_direction public.directions%rowtype;
  v_topic public.voice_topics%rowtype;
  v_service public.voice_services%rowtype;
  v_is_demo boolean;
  v_at timestamptz;
  v_district_id uuid;
  v_problem public.voice_problems%rowtype;
  v_min integer;
  v_radius numeric;
  v_days numeric;
  v_center_lat double precision;
  v_center_lng double precision;
  v_count integer;
  v_created boolean := false;
begin
  select * into v_appeal from public.voice_appeals where id = p_appeal_id for update;
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;
  if v_appeal.topic_status <> 'confirmed' or v_appeal.problem_id is not null then
    return jsonb_build_object('problem_id', v_appeal.problem_id, 'problem_created', false);
  end if;

  select * into v_direction from public.directions where id = v_appeal.direction_id;
  select * into v_topic from public.voice_topics where id = v_appeal.topic_id;
  v_is_demo := v_appeal.is_demo;
  v_at := greatest(v_appeal.created_at, coalesce(v_appeal.topic_confirmed_at, v_appeal.created_at));
  v_district_id := v_appeal.district_id;

  if v_appeal.lat is not null then
    v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
    v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
    v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

    perform pg_advisory_xact_lock(hashtext('voice_rule:' || v_appeal.topic_id::text));

    select * into v_problem
    from public.voice_problems p
    where p.topic_id = v_appeal.topic_id
      and p.status = 'open'
      and p.is_demo = v_is_demo
      and public.voice_distance_m(v_appeal.lat, v_appeal.lng, p.center_lat, p.center_lng) <= v_radius
    order by public.voice_distance_m(v_appeal.lat, v_appeal.lng, p.center_lat, p.center_lng)
    limit 1;

    if found then
      update public.voice_appeals set problem_id = v_problem.id where id = p_appeal_id;
      update public.voice_problems set appeal_count = appeal_count + 1 where id = v_problem.id;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_direction.id, 'appeal_joins_problem',
        format('Новое обращение добавлено к системной проблеме «%s»', v_topic.name),
        'voice_problem', v_problem.id, jsonb_build_object('appeal_id', p_appeal_id)
      );
    else
      select count(*), avg(a.lat), avg(a.lng)
      into v_count, v_center_lat, v_center_lng
      from public.voice_appeals a
      where a.topic_id = v_appeal.topic_id
        and a.problem_id is null
        and a.topic_status = 'confirmed'
        and a.is_demo = v_is_demo
        and a.lat is not null
        and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
        and public.voice_distance_m(v_appeal.lat, v_appeal.lng, a.lat, a.lng) <= v_radius;

      if v_count >= v_min then
        select * into v_service from public.voice_services where id = v_topic.service_id;

        insert into public.voice_problems (
          direction_id, topic_id, service_id, district_id, center_lat, center_lng,
          appeal_count, is_demo, due_at
        )
        values (
          v_direction.id, v_appeal.topic_id, v_topic.service_id, v_district_id,
          v_center_lat, v_center_lng, v_count, v_is_demo,
          now() + make_interval(days => v_service.deadline_days)
        )
        returning * into v_problem;

        update public.voice_appeals a
        set problem_id = v_problem.id
        where a.topic_id = v_appeal.topic_id
          and a.problem_id is null
          and a.topic_status = 'confirmed'
          and a.is_demo = v_is_demo
          and a.lat is not null
          and a.created_at between v_at - make_interval(secs => v_days * 86400) and v_at
          and public.voice_distance_m(v_appeal.lat, v_appeal.lng, a.lat, a.lng) <= v_radius;

        v_created := true;

        insert into public.notification_events (kind, recipient_role, subject, body_text, metadata)
        values (
          'voice.problem_created', 'government',
          format('Системная проблема: %s', v_topic.name),
          format('%s обращений по теме «%s». Ответственный: %s.', v_count, v_topic.name, v_service.name),
          jsonb_build_object('problem_id', v_problem.id, 'direction_id', v_direction.id)
        );

        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        values (
          v_direction.id, 'systemic_problem_created',
          format('Системная проблема «%s»: %s обращений. Ответственный: %s', v_topic.name, v_count, v_service.name),
          'voice_problem', v_problem.id,
          jsonb_build_object('min_reports', v_min, 'radius_m', v_radius, 'window_days', v_days, 'count', v_count, 'due_at', v_problem.due_at)
        );
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'problem_id', v_problem.id,
    'problem_created', v_created
  );
end;
$$;

-- pg_cron: a suggested topic nobody checked in topic_review_hours goes on as is.
create or replace function public.voice_auto_confirm_topics()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_done integer := 0;
begin
  for v_row in
    select a.id, a.direction_id, t.name as topic_name,
      coalesce((d.settings ->> 'topic_review_hours')::integer, 4) as hours
    from public.voice_appeals a
    join public.directions d on d.id = a.direction_id
    join public.voice_topics t on t.id = a.topic_id
    where a.topic_status = 'pending'
      and d.is_active
      and t.is_active
      and a.created_at <= now() - make_interval(hours => coalesce((d.settings ->> 'topic_review_hours')::integer, 4))
    order by a.created_at
    for update of a skip locked
  loop
    begin
      update public.voice_appeals
      set topic_status = 'confirmed', topic_confirmed_at = now()
      where id = v_row.id;

      insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
      values (
        v_row.direction_id, 'topic_auto_confirmed',
        format('Тему обращения не проверили за %s ч, принята предложенная: «%s»', v_row.hours, v_row.topic_name),
        'voice_appeal', v_row.id,
        jsonb_build_object('topic', v_row.topic_name, 'hours', v_row.hours)
      );

      perform public.voice_attach_appeal(v_row.id);
      v_done := v_done + 1;
    exception when others then
      -- The appeal stays pending; the next run tries again. Logged once a day.
      if not exists (
        select 1 from public.automation_log
        where rule = 'topic_auto_confirm_failed' and entity_type = 'voice_appeal' and entity_id = v_row.id
          and created_at > now() - interval '1 day'
      ) then
        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        values (
          v_row.direction_id, 'topic_auto_confirm_failed',
          format('Не удалось автоматически принять тему обращения «%s»; обращение ждёт проверки оператором', v_row.topic_name),
          'voice_appeal', v_row.id,
          jsonb_build_object('topic', v_row.topic_name, 'sqlstate', sqlstate, 'error', left(sqlerrm, 300))
        );
      end if;
    end;
  end loop;

  return v_done;
end;
$$;

-- Appeals gathering near each other that haven't yet reached the systemic rule.
create or replace function public.voice_near_systemic(p_direction_id uuid)
returns table (topic_id uuid, district_id uuid, appeals integer, needed integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_settings jsonb;
  v_min integer;
  v_radius numeric;
  v_days numeric;
begin
  select settings into v_settings from public.directions where id = p_direction_id;
  v_min := coalesce((v_settings ->> 'systemic_min_reports')::integer, 5);
  v_radius := coalesce((v_settings ->> 'systemic_radius_m')::numeric, 300);
  v_days := coalesce((v_settings ->> 'systemic_window_days')::numeric, 30);

  return query
  with waiting as (
    select a.id, a.topic_id, a.district_id, a.lat, a.lng, a.is_demo
    from public.voice_appeals a
    where a.direction_id = p_direction_id and a.problem_id is null and a.lat is not null
      and a.topic_status = 'confirmed'
      and a.created_at > now() - make_interval(secs => v_days * 86400)
  ),
  neighbours as (
    select w.topic_id, w.district_id, (
      select count(*)::integer from waiting o
      where o.topic_id = w.topic_id and o.is_demo = w.is_demo
        and public.voice_distance_m(w.lat, w.lng, o.lat, o.lng) <= v_radius
    ) as appeals
    from waiting w
  )
  select n.topic_id, n.district_id, max(n.appeals)::integer, v_min
  from neighbours n
  where n.appeals >= greatest(2, ceil(v_min * 0.6)) and n.appeals < v_min
  group by n.topic_id, n.district_id
  order by 3 desc;
end;
$$;

-- Topics that grew three weeks in a row.
create or replace function public.voice_topic_trends(p_direction_id uuid)
returns table (topic_id uuid, two_weeks_ago integer, last_week integer, this_week integer)
language sql
stable
security definer
set search_path = public
as $$
  with counts as (
    select a.topic_id,
      count(*) filter (where a.created_at > now() - interval '7 days')::integer as w1,
      count(*) filter (where a.created_at <= now() - interval '7 days' and a.created_at > now() - interval '14 days')::integer as w2,
      count(*) filter (where a.created_at <= now() - interval '14 days')::integer as w3
    from public.voice_appeals a
    where a.direction_id = p_direction_id and a.created_at > now() - interval '21 days'
      and a.topic_status = 'confirmed'
    group by a.topic_id
  )
  select c.topic_id, c.w3, c.w2, c.w1 from counts c
  where c.w1 > c.w2 and c.w2 > c.w3 and c.w1 >= 3
  order by c.w1 desc;
$$;

create or replace function public.direction_send_forecasts()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_direction public.directions%rowtype;
  v_a integer;
  v_b integer;
  v_min integer;
  v_radius numeric;
  v_days numeric;
  v_ru text;
  v_kk text;
  v_sent integer;
  v_total integer := 0;
begin
  for v_direction in select * from public.directions where is_active loop
    if v_direction.module = 'waste_sites' then
      select count(*) into v_a from public.waste_site_forecast(v_direction.id) f
      join public.waste_sites s on s.id = f.site_id
      where not s.is_demo and f.predicted_at < now() + interval '2 days';
      select count(*) into v_b from public.waste_task_risks(v_direction.id) r
      join public.waste_sites s on s.id = r.site_id
      where not s.is_demo;
      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nВероятно переполнятся за 2 дня: %s\nМогут не успеть к сроку: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\n2 күнде толып кетуі мүмкін: %s\nМерзімге үлгермеуі мүмкін: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    else
      -- voice_near_systemic and voice_topic_trends, counted on real appeals only
      -- (their results carry no demo mark, so the counts are made here).
      v_min := coalesce((v_direction.settings ->> 'systemic_min_reports')::integer, 5);
      v_radius := coalesce((v_direction.settings ->> 'systemic_radius_m')::numeric, 300);
      v_days := coalesce((v_direction.settings ->> 'systemic_window_days')::numeric, 30);

      with waiting as (
        select a.topic_id, a.district_id, a.lat, a.lng
        from public.voice_appeals a
        where a.direction_id = v_direction.id and not a.is_demo
          and a.problem_id is null and a.lat is not null
          and a.topic_status = 'confirmed'
          and a.created_at > now() - make_interval(secs => v_days * 86400)
      ),
      neighbours as (
        select w.topic_id, w.district_id, (
          select count(*)::integer from waiting o
          where o.topic_id = w.topic_id
            and public.voice_distance_m(w.lat, w.lng, o.lat, o.lng) <= v_radius
        ) as appeals
        from waiting w
      )
      select count(*) into v_a from (
        select distinct n.topic_id, n.district_id from neighbours n
        where n.appeals >= greatest(2, ceil(v_min * 0.6)) and n.appeals < v_min
      ) g;

      select count(*) into v_b from (
        select a.topic_id,
          count(*) filter (where a.created_at > now() - interval '7 days') as w1,
          count(*) filter (where a.created_at <= now() - interval '7 days' and a.created_at > now() - interval '14 days') as w2,
          count(*) filter (where a.created_at <= now() - interval '14 days') as w3
        from public.voice_appeals a
        where a.direction_id = v_direction.id and not a.is_demo
          and a.topic_status = 'confirmed'
          and a.created_at > now() - interval '21 days'
        group by a.topic_id
      ) c
      where c.w1 > c.w2 and c.w2 > c.w3 and c.w1 >= 3;

      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nСкоро могут стать системными: %s\nТемы растут третью неделю: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\nЖақында жүйелі болуы мүмкін: %s\nҮшінші апта өсіп жатқан тақырыптар: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    end if;

    insert into public.telegram_outbox (chat_id, body)
    select r.chat_id, case when s.lang = 'kk' then v_kk else v_ru end
    from (
      select c.chat_id from public.direction_members m
      join public.telegram_user_chats c on c.user_id = m.user_id
      where m.direction_id = v_direction.id and m.role in ('akimat', 'inspector', 'leader')
    ) r
    left join public.telegram_sessions s on s.chat_id = r.chat_id;

    get diagnostics v_sent = row_count;
    v_total := v_total + v_sent;
  end loop;

  return jsonb_build_object('sent', v_total);
end;
$function$;

revoke all on function public.voice_attach_appeal(uuid) from public, anon, authenticated;
revoke all on function public.voice_auto_confirm_topics() from public, anon, authenticated;
revoke all on function public.voice_near_systemic(uuid) from public, anon, authenticated;
revoke all on function public.voice_topic_trends(uuid) from public, anon, authenticated;
revoke all on function public.direction_send_forecasts() from public, anon, authenticated;
grant execute on function public.voice_attach_appeal(uuid) to service_role;
grant execute on function public.voice_auto_confirm_topics() to service_role;
grant execute on function public.voice_near_systemic(uuid) to service_role;
grant execute on function public.voice_topic_trends(uuid) to service_role;
grant execute on function public.direction_send_forecasts() to service_role;
