-- Tests: demo data never goes to Telegram (P11, task 1).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'DEMO_TELEGRAM_TEST_PASSED',
-- so every row it creates (and every message it queues) is rolled back. Any
-- other error is a failure; 'DEMO_TELEGRAM_TEST_FAILED' lists every check that
-- did not hold. Chat ids 9000000002xx are made up and belong to no real chat.
--
-- Rows queued inside this transaction all have created_at = now() (the
-- transaction start), which is how the checks tell them from other rows.

do $test$
declare
  c_carrier  constant bigint := 900000000201; -- carrier chat of waste-konaev
  c_demo_res constant bigint := 900000000202; -- resident of a demo appeal
  c_escal    constant bigint := 900000000203; -- escalation chat of both directions
  c_leader_w constant bigint := 900000000204; -- leader of waste-konaev
  c_leader_v constant bigint := 900000000205; -- leader of voice-abai
  c_real_res constant bigint := 900000000206; -- resident of a real appeal
  c_demo_w   constant bigint := 900000000207; -- watcher of a demo site
  c_real_w   constant bigint := 900000000208; -- watcher of a real site
  c_carrier_u constant bigint := 900000000209; -- personal chat of the carrier
  c_photo constant text :=
    'https://dvwfjpqbnusjegwtpyau.supabase.co/storage/v1/object/public/reports-images/p11-demo-telegram-test.jpg';

  v_waste uuid;
  v_voice uuid;
  v_carrier_user uuid;
  v_akimat_user uuid;
  v_leader_w uuid;
  v_leader_v uuid;
  v_topic uuid;
  v_topic_name text;
  v_service uuid;
  v_demo_site public.waste_sites%rowtype;
  v_real_site uuid;
  v_demo_task uuid;
  v_real_task uuid;
  v_demo_req uuid;
  v_real_req uuid;
  v_p_demo uuid;
  v_p_real uuid;
  v_a_demo uuid;
  v_a_real uuid;
  v_r jsonb;
  v_n integer;
  v_body text;
  v_fail text[] := '{}';
begin
  ---------------------------------------------------------------- setup
  select id into v_waste from public.directions where slug = 'waste-konaev';
  select id into v_voice from public.directions where slug = 'voice-abai';
  assert v_waste is not null and v_voice is not null, 'both pilot directions exist';

  select user_id into v_carrier_user from public.direction_members
  where direction_id = v_waste and role = 'carrier' limit 1;
  select user_id into v_akimat_user from public.direction_members
  where direction_id = v_waste and role = 'akimat' limit 1;
  select user_id into v_leader_w from public.direction_members
  where direction_id = v_waste and role = 'leader' limit 1;
  select user_id into v_leader_v from public.direction_members
  where direction_id = v_voice and role = 'leader' limit 1;
  assert v_carrier_user is not null and v_akimat_user is not null, 'waste-konaev has a carrier and an akimat member';

  select t.id, t.name, t.service_id into v_topic, v_topic_name, v_service
  from public.voice_topics t where t.direction_id = v_voice and t.service_id is not null limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';

  select s.* into v_demo_site from public.waste_sites s
  where s.direction_id = v_waste and s.is_demo and s.is_active
    and not exists (select 1 from public.waste_tasks t where t.site_id = s.id and t.status <> 'done')
  order by s.code limit 1;
  assert v_demo_site.id is not null, 'a demo site without an open task';

  insert into public.telegram_carrier_chats (direction_id, chat_id) values (v_waste, c_carrier);
  delete from public.telegram_escalation_chats where direction_id in (v_waste, v_voice);
  -- Level 1 recipient of both pilots (P7: recipients belong to a level); only
  -- level 1 is on, so each overdue item sends exactly one message here.
  delete from public.escalation_levels where direction_id in (v_waste, v_voice) and level > 1;
  insert into public.telegram_escalation_chats (direction_id, level, chat_id)
  values (v_waste, 1, c_escal), (v_voice, 1, c_escal);
  insert into public.telegram_user_chats (user_id, chat_id) values (v_carrier_user, c_carrier_u)
  on conflict (user_id) do update set chat_id = excluded.chat_id;
  if v_leader_w is not null then
    insert into public.telegram_user_chats (user_id, chat_id) values (v_leader_w, c_leader_w)
    on conflict (user_id) do update set chat_id = excluded.chat_id;
  end if;
  if v_leader_v is not null then
    insert into public.telegram_user_chats (user_id, chat_id) values (v_leader_v, c_leader_v)
    on conflict (user_id) do update set chat_id = excluded.chat_id;
  end if;

  --------------------------------------- digests and forecasts: only demo
  -- Both pilots hold only demo data now: nothing about them may be queued.
  perform public.direction_send_digests();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_escal;
  if v_n <> 0 then v_fail := v_fail || format('digest with only demo data queued %s messages', v_n); end if;

  perform public.direction_send_forecasts();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id in (c_leader_w, c_leader_v);
  if v_n <> 0 then v_fail := v_fail || format('forecast with only demo data queued %s messages', v_n); end if;

  -------------------------------------------------- overflow → new task
  v_r := public.waste_submit_status(v_demo_site.id, 'overflowing', c_photo, null);
  v_demo_task := (v_r ->> 'task_id')::uuid;
  assert (v_r ->> 'task_created')::boolean, 'demo overflow creates a task';
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_carrier;
  if v_n <> 0 then v_fail := v_fail || format('demo overflow queued %s carrier messages', v_n); end if;

  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  values (v_waste, 'P11-TEST-REAL', 'Тестовая улица, 1', v_demo_site.lat, v_demo_site.lng, false)
  returning id into v_real_site;
  v_r := public.waste_submit_status(v_real_site, 'overflowing', c_photo, null);
  v_real_task := (v_r ->> 'task_id')::uuid;
  assert (v_r ->> 'task_created')::boolean, 'real overflow creates a task';
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_carrier;
  if v_n <> 1 then v_fail := v_fail || format('real overflow: expected 1 carrier message, got %s', v_n); end if;

  ----------------------------------------------------------- assignment
  perform public.waste_assign_task(v_demo_task, v_carrier_user, 'akimat', v_akimat_user, false);
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_carrier_u;
  if v_n <> 0 then v_fail := v_fail || format('demo assignment queued %s messages', v_n); end if;
  perform public.waste_assign_task(v_real_task, v_carrier_user, 'akimat', v_akimat_user, false);
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_carrier_u;
  if v_n <> 1 then v_fail := v_fail || format('real assignment: expected 1 message, got %s', v_n); end if;

  ---------------------------------------------------- extension request
  v_demo_req := (public.waste_request_extension(v_demo_task, v_carrier_user, 2, 'Тест П11') ->> 'request_id')::uuid;
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and body like 'Перевозчик просит%' and body like '%' || v_demo_site.code || '%';
  if v_n <> 0 then v_fail := v_fail || format('demo extension request queued %s messages', v_n); end if;
  v_real_req := (public.waste_request_extension(v_real_task, v_carrier_user, 2, 'Тест П11') ->> 'request_id')::uuid;
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and body like '%P11-TEST-REAL%' and reply_markup::text like '%we:y:' || v_real_req || '%';
  if v_n < 1 then v_fail := v_fail || 'real extension request queued no message'; end if;

  perform public.waste_decide_extension(v_demo_req, false, v_akimat_user);
  perform public.waste_decide_extension(v_real_req, false, v_akimat_user);
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_carrier_u and body like '%продлении срока отказано%';
  if v_n <> 1 then v_fail := v_fail || format('extension decisions: expected 1 message (real), got %s', v_n); end if;

  --------------------------------------------------- leader instruction
  perform public.waste_leader_instruction(v_demo_task, 'Тест П11', null, 'leader', false);
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and body like 'Поручение руководства: площадка ' || v_demo_site.code || '%';
  if v_n <> 0 then v_fail := v_fail || format('demo leader instruction queued %s messages', v_n); end if;

  ------------------------------------------------------ deadline reminder
  update public.waste_tasks set due_at = now() + interval '1 hour', reminded_at = null
  where id in (v_demo_task, v_real_task);
  perform public.waste_remind_deadlines();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_carrier_u and body like 'Скоро срок%';
  if v_n <> 1 then v_fail := v_fail || format('reminders: expected 1 message (real), got %s', v_n); end if;
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and body like 'Скоро срок%' and body like '%' || v_demo_site.code || '%';
  if v_n <> 0 then v_fail := v_fail || format('demo reminder queued %s messages', v_n); end if;

  ------------------------------------------------------ overdue escalation
  update public.waste_tasks set due_at = now() - interval '1 hour', escalated_at = null
  where id in (v_demo_task, v_real_task);
  perform public.waste_run_rules();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_escal and body like 'Площадка %: срок вывоза истёк %';
  if v_n <> 1 then v_fail := v_fail || format('waste escalation: expected 1 message (real), got %s', v_n); end if;
  assert (select escalated_at is not null from public.waste_tasks where id = v_demo_task),
    'the demo task is still escalated in the database';

  ----------------------------------------------------- site cleaned → watchers
  insert into public.telegram_watchers (chat_id, site_id) values (c_demo_w, v_demo_site.id), (c_real_w, v_real_site);
  perform public.waste_apply_status(v_demo_site.id, 'clean', c_photo, 'carrier');
  perform public.waste_apply_status(v_real_site, 'clean', c_photo, 'carrier');
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_demo_w;
  if v_n <> 0 then v_fail := v_fail || format('demo site cleaned queued %s messages', v_n); end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_real_w;
  if v_n <> 1 then v_fail := v_fail || format('real site cleaned: expected 1 message, got %s', v_n); end if;

  ------------------------------------------------------------- voice
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_voice, v_topic, v_service, 43.24, 76.95, 1, true, now() - interval '1 hour')
  returning id into v_p_demo;
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_voice, v_topic, v_service, 43.24, 76.95, 1, false, now() - interval '1 hour')
  returning id into v_p_real;
  insert into public.voice_appeals (direction_id, topic_id, problem_id, lat, lng, body, source, is_demo)
  values (v_voice, v_topic, v_p_demo, 43.24, 76.95, 'Тест П11 демо', 'telegram', true)
  returning id into v_a_demo;
  insert into public.voice_appeals (direction_id, topic_id, problem_id, lat, lng, body, source, is_demo)
  values (v_voice, v_topic, v_p_real, 43.24, 76.95, 'Тест П11', 'telegram', false)
  returning id into v_a_real;
  insert into public.voice_appeal_watchers (appeal_id, chat_id) values (v_a_demo, c_demo_res), (v_a_real, c_real_res);
  insert into public.voice_appeal_owners (appeal_id, chat_id) values (v_a_demo, c_demo_res), (v_a_real, c_real_res);

  -- overdue problems escalate
  perform public.voice_run_rules();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_escal and body like 'Проблема «%»%: срок истёк %';
  if v_n <> 1 then v_fail := v_fail || format('voice escalation: expected 1 message (real), got %s', v_n); end if;
  assert (select escalated_at is not null from public.voice_problems where id = v_p_demo),
    'the demo problem is still escalated in the database';

  -- leader instruction on a demo problem
  perform public.voice_leader_instruction(v_p_demo, 'Тест П11', null, 'leader', false);
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and body like 'Поручение руководства: ' || v_topic_name || '%';
  if v_n <> 0 then v_fail := v_fail || format('demo voice leader instruction queued %s messages', v_n); end if;

  -- resolved: watchers hear about it, owners get «Решено?»
  perform public.voice_resolve_problem(v_p_demo, 'Тест П11', 'service', false);
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_demo_res;
  if v_n <> 0 then v_fail := v_fail || format('demo problem resolved queued %s messages', v_n); end if;
  perform public.voice_resolve_problem(v_p_real, 'Тест П11', 'service', false);
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_real_res;
  if v_n <> 2 then v_fail := v_fail || format('real problem resolved: expected 2 messages, got %s', v_n); end if;

  -------------------------------------- digests: demo and real together
  -- Only the real rows are counted: one overdue task with a carrier, the
  -- cleaned real site is fresh; one real appeal today, no open real problems.
  perform public.direction_send_digests();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_escal and body like 'Сводка на утро: %';
  if v_n <> 2 then v_fail := v_fail || format('digests in this test: expected 2 (one per pilot, mixed run only), got %s', v_n); end if;
  select body into v_body from public.telegram_outbox
  where created_at = now() and chat_id = c_escal and body like 'Сводка на утро: %'
    and body like '%Просрочено заданий:%';
  if v_body is null then
    v_fail := v_fail || 'mixed waste digest was not queued';
  elsif v_body not like '%Просрочено заданий: 1%' or v_body not like '%Без исполнителя: 0%'
     or v_body not like '%Площадок без свежих данных: 0%' then
    v_fail := v_fail || ('waste digest counts demo rows: ' || replace(v_body, E'\n', ' | '));
  end if;
  v_body := null;
  select body into v_body from public.telegram_outbox
  where created_at = now() and chat_id = c_escal and body like 'Сводка на утро: %'
    and body like '%Открытых проблем:%';
  if v_body is null then
    v_fail := v_fail || 'mixed voice digest was not queued';
  elsif v_body not like '%Открытых проблем: 0%' or v_body not like '%Новых обращений за сутки: 1' then
    v_fail := v_fail || ('voice digest counts demo rows: ' || replace(v_body, E'\n', ' | '));
  end if;

  if cardinality(v_fail) > 0 then
    raise exception 'DEMO_TELEGRAM_TEST_FAILED: %', array_to_string(v_fail, ' ;; ');
  end if;
  raise exception 'DEMO_TELEGRAM_TEST_PASSED';
end;
$test$;
