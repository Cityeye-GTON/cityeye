-- Tests: overdue messages climb the levels and stop at the ceiling (P7, task 2).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'ESCALATION_RULES_TEST_PASSED',
-- so every row it creates (and every message it queues) is rolled back. Any
-- other error is a failure; 'ESCALATION_RULES_TEST_FAILED' lists every check that
-- did not hold. Chat ids 9000000008xx are made up and belong to no real chat.
--
-- now() is fixed inside the transaction, so time is set by putting due_at in
-- the past and by setting escalation_levels.enabled_at explicitly. Messages
-- queued here have created_at = now(); site codes P7R-xx tell ours apart.

do $test$
declare
  c_l1  constant bigint := 900000000801; -- level 1 of both pilots, Kazakh
  c_l2a constant bigint := 900000000802; -- level 2 of both pilots, Russian
  c_l2b constant bigint := 900000000803; -- level 2 of waste-konaev, Russian
  c_new constant bigint := 900000000804; -- joins by invite
  c_photo constant text :=
    'https://dvwfjpqbnusjegwtpyau.supabase.co/storage/v1/object/public/reports-images/p7-escalation-rules-test.jpg';

  v_waste uuid;
  v_voice uuid;
  v_carrier_user uuid;
  v_akimat_user uuid;
  v_topic public.voice_topics%rowtype;
  v_service public.voice_services%rowtype;
  v_site uuid[] := '{}';
  v_t uuid[] := array_fill(null::uuid, array[10]);
  v_site_id uuid;
  v_report uuid;
  v_ticket jsonb;
  v_req uuid;
  v_p_real uuid;
  v_p_demo uuid;
  v_r jsonb;
  v_n integer;
  v_m integer;
  v_body text;
  v_levels integer[];
  v_state text;
  v_task public.waste_tasks%rowtype;
  v_t11 uuid;
  v_at timestamptz;
  v_fail text[] := '{}';
  i integer;
begin
  ---------------------------------------------------------------- setup
  select id into v_waste from public.directions where slug = 'waste-konaev';
  select id into v_voice from public.directions where slug = 'voice-abai';
  assert v_waste is not null and v_voice is not null, 'both pilot directions exist';
  select user_id into v_carrier_user from public.direction_members
  where direction_id = v_waste and role = 'carrier' limit 1;
  select m.user_id into v_akimat_user from public.direction_members m
  join public.profiles p on p.id = m.user_id
  where m.direction_id = v_waste and m.role = 'akimat' and p.status = 'active' limit 1;
  assert v_carrier_user is not null and v_akimat_user is not null, 'waste-konaev has a carrier and an active akimat member';
  select * into v_topic from public.voice_topics where direction_id = v_voice and service_id is not null limit 1;
  select * into v_service from public.voice_services where id = v_topic.service_id;
  assert v_topic.id is not null, 'voice-abai has a topic with a service';

  -- Levels: 1 (0 h) and 2 (24 h) on for a month, 3 (48 h) off.
  delete from public.escalation_levels where direction_id in (v_waste, v_voice) and level > 1;
  update public.escalation_levels
  set name = 'Ответственный ЖКХ', delay_hours = 0, enabled = true, enabled_at = now() - interval '30 days'
  where direction_id in (v_waste, v_voice) and level = 1;
  insert into public.escalation_levels (direction_id, level, name, delay_hours, enabled, enabled_at)
  select d, 2, 'Начальник отдела', 24, true, now() - interval '30 days' from unnest(array[v_waste, v_voice]) d;
  insert into public.escalation_levels (direction_id, level, name, delay_hours, enabled, enabled_at)
  select d, 3, 'Заместитель акима', 48, false, null from unnest(array[v_waste, v_voice]) d;

  delete from public.telegram_escalation_chats where direction_id in (v_waste, v_voice);
  insert into public.telegram_escalation_chats (direction_id, level, chat_id) values
    (v_waste, 1, c_l1), (v_waste, 2, c_l2a), (v_waste, 2, c_l2b),
    (v_voice, 1, c_l1), (v_voice, 2, c_l2a);
  insert into public.telegram_sessions (chat_id, lang) values (c_l1, 'kk'), (c_l2a, 'ru'), (c_l2b, 'ru')
  on conflict (chat_id) do update set lang = excluded.lang;

  -- Sites P7R-01..P7R-10; P7R-10 is demo.
  for i in 1..10 loop
    insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
    values (v_waste, format('P7R-%s', lpad(i::text, 2, '0')), format('Тестовая улица %s', i), 43.86, 77.06, i = 10)
    returning id into v_site_id;
    v_site := v_site || v_site_id;
  end loop;

  -- 1: 1 h overdue. 2: 25 h. 3: 25 h, photo waiting for review. 5: 50 h.
  -- 6, 7, 8: 1 h. 10: demo, 25 h.
  for i in 1..10 loop
    continue when i in (4, 9);
    insert into public.waste_tasks (site_id, before_photo_url, due_at, status)
    values (
      v_site[i], c_photo,
      now() - case when i in (2, 3, 10) then interval '25 hours' when i = 5 then interval '50 hours' else interval '1 hour' end,
      case when i = 3 then 'needs_review' else 'open' end
    )
    returning id into v_site_id;
    v_t[i] := v_site_id;
  end loop;

  ------------------------------------------------------------- first run
  v_r := public.waste_run_rules();
  if coalesce((v_r ->> 'escalated')::int, 0) < 7 then
    v_fail := v_fail || ('first run: expected at least 7 steps, got ' || v_r::text);
  end if;

  -- 1 h overdue → level 1 only, Kazakh text, escalated_at = now().
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[1] and cycle = 1;
  if v_levels is distinct from array[1]::integer[] then v_fail := v_fail || format('1 h overdue: steps %s', v_levels); end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id in (c_l1, c_l2a, c_l2b) and body like '%P7R-01,%';
  if v_n <> 1 then v_fail := v_fail || format('1 h overdue: expected 1 message, got %s', v_n); end if;
  select body into v_body from public.telegram_outbox where created_at = now() and chat_id = c_l1 and body like '%P7R-01,%';
  if v_body is distinct from 'Алаң P7R-01, Тестовая улица 1: шығару мерзімі 1 сағ бұрын өтті.' then
    v_fail := v_fail || ('Kazakh waste text: ' || coalesce(v_body, 'none'));
  end if;
  if (select escalated_at from public.waste_tasks where id = v_t[1]) is distinct from now() then
    v_fail := v_fail || 'escalated_at is not the time of level 1';
  end if;
  if not exists (
    select 1 from public.automation_log
    where created_at = now() and entity_id = v_t[1] and rule = 'task_overdue_escalates'
      and summary = 'Площадка P7R-01: срок прошёл, сообщено: Ответственный ЖКХ'
      and (details ->> 'level')::int = 1 and details ->> 'level_name' = 'Ответственный ЖКХ'
      and (details ->> 'cycle')::int = 1 and (details ->> 'recipients')::int = 1
  ) then
    v_fail := v_fail || 'level 1 log line is missing or wrong';
  end if;

  -- 25 h overdue → levels 1 and 2; level 2 has two chats but one step.
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[2] and cycle = 1;
  if v_levels is distinct from array[1, 2]::integer[] then v_fail := v_fail || format('25 h overdue: steps %s', v_levels); end if;
  if (select recipients from public.escalation_steps
      where entity_type = 'waste_task' and entity_id = v_t[2] and level = 2) is distinct from 2 then
    v_fail := v_fail || 'level 2 step does not count its 2 recipients';
  end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id in (c_l1, c_l2a, c_l2b) and body like '%P7R-02,%';
  if v_n <> 3 then v_fail := v_fail || format('25 h overdue: expected 3 messages, got %s', v_n); end if;
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id in (c_l2a, c_l2b)
    and body = 'Площадка P7R-02, Тестовая улица 2: срок вывоза истёк 25 ч назад.';
  if v_n <> 2 then v_fail := v_fail || format('Russian waste text to level 2: %s of 2', v_n); end if;
  select count(*) into v_n from public.notification_events
  where created_at = now() and metadata ->> 'task_id' = v_t[2]::text;
  if v_n <> 1 then v_fail := v_fail || format('notification_events: expected 1 (level 1 only), got %s', v_n); end if;

  -- Photo waiting for review → nothing.
  select count(*) into v_n from public.escalation_steps where entity_type = 'waste_task' and entity_id = v_t[3];
  if v_n <> 0 then v_fail := v_fail || format('needs_review task got %s steps', v_n); end if;

  -- 50 h overdue, level 3 off → the ceiling is level 2.
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[5];
  if v_levels is distinct from array[1, 2]::integer[] then v_fail := v_fail || format('ceiling: steps %s', v_levels); end if;

  -- Demo: steps are written, nothing is queued.
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[10];
  if v_levels is distinct from array[1, 2]::integer[] then v_fail := v_fail || format('demo task: steps %s', v_levels); end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and body like '%P7R-10,%';
  if v_n <> 0 then v_fail := v_fail || format('demo task queued %s messages', v_n); end if;

  ------------------------------------------------------- second run: no repeats
  select count(*) into v_n from public.escalation_steps where entity_id = any (v_t);
  select count(*) into v_m from public.telegram_outbox where created_at = now() and chat_id in (c_l1, c_l2a, c_l2b);
  perform public.waste_run_rules();
  if (select count(*) from public.escalation_steps where entity_id = any (v_t)) <> v_n then
    v_fail := v_fail || 'second run added steps';
  end if;
  if (select count(*) from public.telegram_outbox where created_at = now() and chat_id in (c_l1, c_l2a, c_l2b)) <> v_m then
    v_fail := v_fail || 'second run queued messages';
  end if;

  ------------------------------------------ level 2 switched on just now
  update public.escalation_levels set enabled_at = now() where direction_id = v_waste and level = 2;
  insert into public.waste_tasks (site_id, before_photo_url, due_at) values (v_site[4], c_photo, now() - interval '25 hours')
  returning id into v_site_id;
  v_t[4] := v_site_id;
  perform public.waste_run_rules();
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[4];
  if v_levels is distinct from array[1]::integer[] then
    v_fail := v_fail || format('level 2 enabled just now still reached old overdue work: steps %s', v_levels);
  end if;

  ------------------------------------------ level 2 switched off after step 1
  update public.escalation_levels set enabled = false, enabled_at = now() - interval '30 days'
  where direction_id = v_waste and level = 2;
  update public.waste_tasks set due_at = now() - interval '25 hours' where id = v_t[6];
  perform public.waste_run_rules();
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[6];
  if v_levels is distinct from array[1]::integer[] then
    v_fail := v_fail || format('level 2 switched off still sent: steps %s', v_levels);
  end if;

  ------------------------------------------------- photo rejected → cycle 2
  update public.waste_tasks set status = 'needs_review', after_photo_url = c_photo, after_photo_at = now()
  where id = v_t[7];
  perform public.waste_run_rules();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_akimat_user, 'role', 'authenticated')::text, true);
  perform public.waste_review_task(v_t[7], false, 'Тест П7', null);
  perform set_config('request.jwt.claims', '', true);
  select * into v_task from public.waste_tasks where id = v_t[7];
  if v_task.escalation_cycle <> 2 or v_task.escalated_at is not null or v_task.status <> 'open' then
    v_fail := v_fail || format('rejected photo: cycle %s, escalated_at %s, status %s',
      v_task.escalation_cycle, v_task.escalated_at, v_task.status);
  end if;
  perform public.waste_run_rules();
  select array_agg(cycle * 10 + level order by cycle, level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[7];
  if v_levels is distinct from array[11, 21]::integer[] then
    v_fail := v_fail || format('rejected photo: steps (cycle*10+level) %s', v_levels);
  end if;
  if (select escalated_at from public.waste_tasks where id = v_t[7]) is distinct from now() then
    v_fail := v_fail || 'new cycle did not set escalated_at at its level 1';
  end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id in (c_l1, c_l2a, c_l2b) and body like '%P7R-07,%';
  if v_n <> 2 then v_fail := v_fail || format('rejected photo: expected 2 level 1 messages (one per cycle), got %s', v_n); end if;

  ------------------------------------------ approved extension → cycle 2
  perform public.waste_assign_task(v_t[8], v_carrier_user, 'akimat', v_akimat_user, false);
  v_req := (public.waste_request_extension(v_t[8], v_carrier_user, 2, 'Тест П7') ->> 'request_id')::uuid;
  perform public.waste_decide_extension(v_req, true, v_akimat_user);
  select * into v_task from public.waste_tasks where id = v_t[8];
  if v_task.escalation_cycle <> 2 or v_task.escalated_at is not null or v_task.due_at <= now() then
    v_fail := v_fail || format('approved extension: cycle %s, escalated_at %s, due_at %s',
      v_task.escalation_cycle, v_task.escalated_at, v_task.due_at);
  end if;
  perform public.waste_run_rules();
  select count(*) into v_n from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t[8] and cycle = 2;
  if v_n <> 0 then v_fail := v_fail || format('extended task got %s steps before its new deadline', v_n); end if;

  --------------------------------------- resident says «не решено» → cycle 2
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url, created_at)
  values (v_site[9], 'overflowing', 'resident', c_photo, now() - interval '1 day')
  returning id into v_report;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at, status, after_photo_url, after_photo_at, closed_at)
  values (v_site[9], c_photo, now() - interval '1 hour', now() - interval '1 day', 'done', c_photo,
          now() - interval '3 hours', now() - interval '2 hours')
  returning id into v_site_id;
  v_t[9] := v_site_id;
  v_ticket := public.ticket_issue('waste-konaev', 'waste_report', v_report);
  perform public.ticket_confirm(v_ticket ->> 'code', (v_ticket ->> 'secret')::uuid, false);
  select * into v_task from public.waste_tasks where id = v_t[9];
  if v_task.escalation_cycle <> 2 or v_task.escalated_at is not null or v_task.status <> 'open' then
    v_fail := v_fail || format('ticket_confirm(false): cycle %s, escalated_at %s, status %s',
      v_task.escalation_cycle, v_task.escalated_at, v_task.status);
  end if;

  ------------------------------------------------------------------ voice
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_voice, v_topic.id, v_service.id, 43.24, 76.95, 1, false, now() - interval '2 days')
  returning id into v_p_real;
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_voice, v_topic.id, v_service.id, 43.24, 76.95, 1, true, now() - interval '2 days')
  returning id into v_p_demo;

  perform public.voice_run_rules();
  select array_agg(level::text || ':' || recipients order by level) into v_body from (
    select level, recipients from public.escalation_steps where entity_type = 'voice_problem' and entity_id = v_p_real
  ) s;
  if v_body is distinct from '{1:1,2:1}' then v_fail := v_fail || ('voice 2 days overdue: steps ' || coalesce(v_body, 'none')); end if;
  select array_agg(level::text || ':' || recipients order by level) into v_body from (
    select level, recipients from public.escalation_steps where entity_type = 'voice_problem' and entity_id = v_p_demo
  ) s;
  if v_body is distinct from '{1:0,2:0}' then v_fail := v_fail || ('voice demo: steps ' || coalesce(v_body, 'none')); end if;
  if not exists (
    select 1 from public.telegram_outbox where created_at = now() and chat_id = c_l2a
      and body = format('Проблема «%s», ответственный %s: срок истёк 2 дн. назад.', v_topic.name, v_service.name)
  ) then
    v_fail := v_fail || 'Russian voice text is missing';
  end if;
  if not exists (
    select 1 from public.telegram_outbox where created_at = now() and chat_id = c_l1
      and body = format('«%s» мәселесі, жауапты %s: мерзімі 2 күн бұрын өтті.',
                        coalesce(v_topic.name_kk, v_topic.name), coalesce(v_service.name_kk, v_service.name))
  ) then
    v_fail := v_fail || 'Kazakh voice text is missing';
  end if;
  if not exists (
    select 1 from public.automation_log where created_at = now() and entity_id = v_p_real
      and rule = 'problem_overdue_escalates'
      and summary = format('Системная проблема «%s»: срок прошёл, сообщено: Начальник отдела', v_topic.name)
  ) then
    v_fail := v_fail || 'voice level 2 log line is missing';
  end if;
  if (select escalated_at from public.voice_problems where id = v_p_real) is distinct from now() then
    v_fail := v_fail || 'voice escalated_at is not the time of level 1';
  end if;

  -- Resolved: a level 3 switched on afterwards does not reach it.
  perform public.voice_resolve_problem(v_p_real, 'Тест П7', 'service', false);
  update public.escalation_levels set enabled = true, delay_hours = 24, enabled_at = now() - interval '30 days'
  where direction_id = v_voice and level = 3;
  perform public.voice_run_rules();
  select count(*) into v_n from public.escalation_steps where entity_type = 'voice_problem' and entity_id = v_p_real;
  if v_n <> 2 then v_fail := v_fail || format('resolved problem: expected 2 steps, got %s', v_n); end if;
  -- The open demo problem does climb to level 3: the level itself works.
  select count(*) into v_n from public.escalation_steps
  where entity_type = 'voice_problem' and entity_id = v_p_demo and level = 3;
  if v_n <> 1 then v_fail := v_fail || 'level 3 switched on did not reach an open problem'; end if;

  -------------------------------------------------- settings follow-ups
  perform public.escalation_update_levels('waste-konaev',
    '[{"level": 2, "name": "Начальник отдела", "delay_hours": 24, "enabled": true},
      {"level": 3, "name": "Заместитель акима", "delay_hours": 48, "enabled": true}]', 'akimat', false);
  begin
    perform public.escalation_update_levels('waste-konaev', '[{"level": 2, "enabled": false}]', 'akimat', false);
    v_fail := v_fail || 'level 2 was switched off while level 3 is on';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('level 2 off under 3: sqlstate ' || v_state); end if;
  end;
  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 2, "name": "А", "delay_hours": 24, "enabled": true},
        {"level": 2, "name": "Б", "delay_hours": 24, "enabled": true}]', 'akimat', false);
    v_fail := v_fail || 'a level listed twice was accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('duplicate level: sqlstate ' || v_state); end if;
  end;
  perform public.escalation_update_levels('waste-konaev', '[{"level": 3, "enabled": false}]', 'akimat', false);
  if (select name from public.escalation_levels where direction_id = v_waste and level = 3)
     is distinct from 'Заместитель акима' then
    v_fail := v_fail || 'switching level 3 off without a name dropped its name';
  end if;

  ------------------------------------- level 2 hours shortened 72 h → 24 h
  -- Level 2 on for a month at 72 h; a task 30 h overdue has not reached it.
  -- Shortening to 24 h must not send it there: enabled_at moves to now().
  update public.escalation_levels set enabled = true, delay_hours = 72, enabled_at = now() - interval '30 days'
  where direction_id = v_waste and level = 2;
  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  values (v_waste, 'P7R-11', 'Тестовая улица 11', 43.86, 77.06, false)
  returning id into v_site_id;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, status)
  values (v_site_id, c_photo, now() - interval '30 hours', 'open')
  returning id into v_t11;
  perform public.escalation_update_levels('waste-konaev',
    '[{"level": 2, "name": "Начальник отдела", "delay_hours": 24, "enabled": true}]', 'akimat', false);
  if (select enabled_at from public.escalation_levels where direction_id = v_waste and level = 2)
     is distinct from now() then
    v_fail := v_fail || 'shortening level 2 hours did not move enabled_at to now()'::text;
  end if;
  perform public.waste_run_rules();
  select array_agg(level order by level) into v_levels from public.escalation_steps
  where entity_type = 'waste_task' and entity_id = v_t11;
  if v_levels is distinct from array[1]::integer[] then
    v_fail := v_fail || format('shortening level 2 hours reached old overdue work: steps %s', v_levels);
  end if;
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id in (c_l2a, c_l2b) and body like '%P7R-11,%';
  if v_n <> 0 then v_fail := v_fail || format('shortened level 2 queued %s messages for old overdue work', v_n); end if;

  -- Lengthening the hours does not move enabled_at.
  v_at := now() - interval '10 days';
  update public.escalation_levels set enabled_at = v_at where direction_id = v_waste and level = 2;
  perform public.escalation_update_levels('waste-konaev',
    '[{"level": 2, "name": "Начальник отдела", "delay_hours": 48, "enabled": true}]', 'akimat', false);
  if (select enabled_at from public.escalation_levels where direction_id = v_waste and level = 2)
     is distinct from v_at then
    v_fail := v_fail || 'lengthening level 2 hours moved enabled_at'::text;
  end if;

  ------------------------------------------------------ invite log text
  perform public.telegram_accept_invite(
    public.telegram_create_invite('waste-konaev', 'escalation', 'akimat', false, 1::smallint), c_new);
  if not exists (
    select 1 from public.automation_log where created_at = now() and direction_id = v_waste
      and rule = 'telegram_connected' and summary = 'К боту подключён получатель сообщений о просрочке'
  ) then
    v_fail := v_fail || 'telegram_connected summary is not the new text';
  end if;
  select count(*) into v_n from public.automation_log
  where created_at = now() and (summary ilike '%эскалац%' or summary ilike '%нарушен%');
  if v_n <> 0 then v_fail := v_fail || format('%s log lines in this test use the forbidden words', v_n); end if;

  ------------------------------------------------------------ privileges
  select count(*) into v_n
  from unnest(array[
    'public.escalation_due_levels(uuid, timestamptz)',
    'public.waste_run_rules()',
    'public.voice_run_rules()',
    'public.waste_decide_extension(uuid, boolean, uuid)',
    'public.ticket_confirm(text, uuid, boolean)'
  ]) f, unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, f, 'execute');
  if v_n <> 0 then v_fail := v_fail || format('anon/authenticated can execute %s rule functions', v_n); end if;

  if cardinality(v_fail) > 0 then
    raise exception 'ESCALATION_RULES_TEST_FAILED: %', array_to_string(v_fail, ' ;; ');
  end if;
  raise exception 'ESCALATION_RULES_TEST_PASSED';
end;
$test$;
