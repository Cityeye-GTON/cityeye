-- Tests: an appeal whose topic came from the model waits for an operator
-- (AI intake and routing, task 1).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'VOICE_TOPIC_REVIEW_TEST_PASSED',
-- so every row it creates is rolled back. Any other error is a failure;
-- 'VOICE_TOPIC_REVIEW_TEST_FAILED' lists every check that did not hold.
--
-- Points are near lat 10 / lng 10, far from Abai, and 0.1° (~11 km) apart, so
-- no real problem is near them. now() is fixed inside the transaction; age is
-- set through p_created_at. No message goes to Telegram: the outbox is counted
-- at the start and at the end.

do $test$
declare
  v_dir uuid;
  v_waste_slug text;
  v_topic public.voice_topics%rowtype;
  v_topic2 public.voice_topics%rowtype;
  v_outbox_before integer;
  v_r jsonb;
  v_a1 uuid;
  v_a2 uuid;
  v_problem uuid;
  v_n integer;
  v_state text;
  v_settings jsonb;
  v_bad uuid;
  v_good uuid;
  v_a3 uuid;
  v_txt text;
  i integer;
  v_fail text[] := '{}';
begin
  ---------------------------------------------------------------- setup
  select id into v_dir from public.directions where slug = 'voice-abai';
  assert v_dir is not null, 'voice-abai exists';
  select slug into v_waste_slug from public.directions where module = 'waste_sites' and is_active limit 1;
  select * into v_topic from public.voice_topics
  where direction_id = v_dir and is_active and service_id is not null order by name limit 1;
  select * into v_topic2 from public.voice_topics
  where direction_id = v_dir and is_active and service_id is not null and id <> v_topic.id order by name limit 1;
  assert v_topic.id is not null and v_topic2.id is not null, 'voice-abai has two topics with a service';

  select count(*) into v_outbox_before from public.telegram_outbox;

  -- Two appeals make a problem; demo allowed; mode A; 4 hours.
  update public.directions
  set settings = settings || '{"systemic_min_reports": 2, "systemic_radius_m": 300, "systemic_window_days": 30, "demo_enabled": true}'::jsonb
                          - 'topic_review_direct' - 'topic_review_hours'
  where id = v_dir;

  ------------------------------------------- site (resident): as before
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.0, 10.0, null, 'тест сайт 1', 'web', 'resident', false);
  if v_r ->> 'topic_status' is distinct from 'confirmed' then
    v_fail := v_fail || ('site: topic_status ' || coalesce(v_r ->> 'topic_status', 'none'))::text;
  end if;
  v_a1 := (v_r ->> 'appeal_id')::uuid;
  if not exists (select 1 from public.voice_appeals where id = v_a1
                 and topic_status = 'confirmed' and topic_source = 'resident' and topic_confidence is null) then
    v_fail := v_fail || 'site: stored appeal is not confirmed/resident'::text;
  end if;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.0, 10.0005, null, 'тест сайт 2', 'web', 'resident', false);
  if not coalesce((v_r ->> 'problem_created')::boolean, false) or v_r ->> 'problem_id' is null then
    v_fail := v_fail || ('site: second appeal did not create the problem: ' || v_r::text)::text;
  end if;
  if not (v_r ? 'appeal_id' and v_r ? 'district' and v_r ? 'problem_id' and v_r ? 'problem_created') then
    v_fail := v_fail || ('site: answer lost a field: ' || v_r::text)::text;
  end if;
  if (select problem_id from public.voice_appeals where id = v_a1)::text is distinct from v_r ->> 'problem_id' then
    v_fail := v_fail || 'site: first appeal is not in the new problem'::text;
  end if;
  if exists (select 1 from public.automation_log where rule = 'ai_topic_suggested' and entity_id = v_a1) then
    v_fail := v_fail || 'site: ai_topic_suggested written for a resident topic'::text;
  end if;

  ------------------------------- model, mode A: pending, no problem at all
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.1, 10.0, null, 'тест 1', 'telegram', 'resident', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.1, 10.0005, null, 'тест текст жителя', 'telegram', 'resident', false,
                                    null, 'model', 'high');
  v_a2 := (v_r ->> 'appeal_id')::uuid;
  if v_r ->> 'topic_status' is distinct from 'pending' then
    v_fail := v_fail || ('mode A: topic_status ' || coalesce(v_r ->> 'topic_status', 'none'))::text;
  end if;
  if v_r ->> 'problem_id' is not null or coalesce((v_r ->> 'problem_created')::boolean, false) then
    v_fail := v_fail || ('mode A: pending appeal made or joined a problem: ' || v_r::text)::text;
  end if;
  select count(*) into v_n from public.voice_problems where topic_id = v_topic.id and center_lat between 10.05 and 10.15;
  if v_n <> 0 then v_fail := v_fail || 'mode A: a problem exists at the threshold'::text; end if;
  if not exists (select 1 from public.voice_appeals where id = v_a2
                 and topic_status = 'pending' and topic_source = 'model' and topic_confidence = 'high'
                 and problem_id is null and topic_confirmed_at is null) then
    v_fail := v_fail || 'mode A: stored appeal fields are wrong'::text;
  end if;
  if not exists (select 1 from public.automation_log where rule = 'ai_topic_suggested' and entity_id = v_a2
                 and details ->> 'confidence' = 'high' and details ->> 'topic_id' = v_topic.id::text
                 and summary not like '%тест текст жителя%' and details::text not like '%тест текст жителя%') then
    v_fail := v_fail || 'mode A: ai_topic_suggested missing, wrong or holds the resident text'::text;
  end if;
  -- A later resident appeal does not sweep the pending one into a problem.
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.1, 10.001, null, 'тест 3', 'telegram', 'resident', false);
  if (select problem_id from public.voice_appeals where id = v_a2) is not null then
    v_fail := v_fail || 'mode A: pending appeal swept into a new problem'::text;
  end if;
  v_problem := (v_r ->> 'problem_id')::uuid;

  -- Confirm → joins the problem; second confirm changes nothing.
  v_r := public.voice_confirm_topic(v_a2, v_topic.id, 'operator', false);
  if v_r ->> 'problem_id' is distinct from v_problem::text then
    v_fail := v_fail || ('confirm: did not join the problem: ' || v_r::text)::text;
  end if;
  if not exists (select 1 from public.voice_appeals where id = v_a2 and topic_status = 'confirmed' and topic_confirmed_at = now()) then
    v_fail := v_fail || 'confirm: appeal not confirmed'::text;
  end if;
  if not exists (select 1 from public.automation_log where rule = 'topic_confirmed' and entity_id = v_a2 and not is_automatic) then
    v_fail := v_fail || 'confirm: topic_confirmed log missing'::text;
  end if;
  select appeal_count into v_n from public.voice_problems where id = v_problem;
  if v_n <> 3 then v_fail := v_fail || format('confirm: appeal_count %s, expected 3', v_n)::text; end if;
  v_r := public.voice_confirm_topic(v_a2, v_topic2.id, 'akimat', false);
  if not coalesce((v_r ->> 'already')::boolean, false) then
    v_fail := v_fail || ('second confirm: no already: ' || v_r::text)::text;
  end if;
  if (select appeal_count from public.voice_problems where id = v_problem) <> 3
     or (select topic_id from public.voice_appeals where id = v_a2) <> v_topic.id then
    v_fail := v_fail || 'second confirm changed something'::text;
  end if;

  -------------------------------------------------- confirm with another topic
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.2, 10.0, null, 'тест 4', 'telegram', 'resident', false,
                                    null, 'model', 'low');
  v_a1 := (v_r ->> 'appeal_id')::uuid;
  v_r := public.voice_confirm_topic(v_a1, v_topic2.id, 'akimat', false);
  if (select topic_id from public.voice_appeals where id = v_a1) <> v_topic2.id then
    v_fail := v_fail || 'change: topic not set'::text;
  end if;
  if not exists (select 1 from public.automation_log where rule = 'topic_changed' and entity_id = v_a1
                 and details ->> 'from_topic_id' = v_topic.id::text and details ->> 'topic_id' = v_topic2.id::text) then
    v_fail := v_fail || 'change: topic_changed log missing'::text;
  end if;

  ------------------------------------------------------------- mode B
  perform public.direction_update_settings('voice-abai', '{"topic_review_direct": true}'::jsonb, 'akimat', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.3, 10.0, null, 'тест 5', 'telegram', 'resident', false,
                                    null, 'model', 'high');
  if v_r ->> 'topic_status' is distinct from 'confirmed' then
    v_fail := v_fail || ('mode B high: ' || v_r::text)::text;
  end if;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.3, 10.1, null, 'тест 6', 'telegram', 'resident', false,
                                    null, 'model', 'low');
  if v_r ->> 'topic_status' is distinct from 'pending' then
    v_fail := v_fail || ('mode B low: ' || v_r::text)::text;
  end if;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.3, 10.2, null, 'тест 7', 'telegram', 'resident', false,
                                    null, 'model', null);
  if v_r ->> 'topic_status' is distinct from 'pending' then
    v_fail := v_fail || ('mode B no confidence: ' || v_r::text)::text;
  end if;
  perform public.direction_update_settings('voice-abai', '{"topic_review_direct": false, "topic_review_hours": 4}'::jsonb, 'akimat', false);

  ------------------------------------------------------------ auto-confirm
  -- Mark every pending appeal made so far as fresh, so only ours below are old.
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.4, 10.0, null, 'тест 8', 'telegram', 'resident', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.4, 10.0005, null, 'тест 9', 'telegram', 'resident', false,
                                    now() - interval '5 hours', 'model', 'high');
  v_a1 := (v_r ->> 'appeal_id')::uuid;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.5, 10.0, null, 'тест 10', 'telegram', 'resident', false,
                                    now() - interval '3 hours', 'model', 'high');
  v_a2 := (v_r ->> 'appeal_id')::uuid;
  v_n := public.voice_auto_confirm_topics();
  if v_n < 1 then v_fail := v_fail || format('auto: confirmed %s', v_n)::text; end if;
  if not exists (select 1 from public.voice_appeals where id = v_a1 and topic_status = 'confirmed' and problem_id is not null) then
    v_fail := v_fail || 'auto: 5 h old appeal not confirmed and attached'::text;
  end if;
  if not exists (select 1 from public.automation_log where rule = 'topic_auto_confirmed' and entity_id = v_a1) then
    v_fail := v_fail || 'auto: topic_auto_confirmed log missing'::text;
  end if;
  if (select topic_status from public.voice_appeals where id = v_a2) <> 'pending' then
    v_fail := v_fail || 'auto: 3 h old appeal was confirmed'::text;
  end if;
  select problem_id into v_problem from public.voice_appeals where id = v_a1;
  v_r := public.voice_confirm_topic(v_a1, v_topic.id, 'operator', false);
  if not coalesce((v_r ->> 'already')::boolean, false)
     or (select appeal_count from public.voice_problems where id = v_problem) <> 2 then
    v_fail := v_fail || ('auto then confirm: attached twice or no already: ' || v_r::text)::text;
  end if;

  ------------------------------------------------------------ rights/errors
  begin
    perform public.voice_confirm_topic(v_a2, v_topic.id, 'service', false);
    v_fail := v_fail || 'service role confirmed a topic'::text;
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.voice_confirm_topic(v_a2, gen_random_uuid(), 'operator', false);
    v_fail := v_fail || 'unknown topic accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.voice_confirm_topic(v_a2, v_topic.id, 'operator', true);
    v_fail := v_fail || 'demo role confirmed a real appeal'::text;
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.direction_update_settings('voice-abai', '{"topic_review_hours": 49}'::jsonb, 'akimat', false);
    v_fail := v_fail || 'topic_review_hours = 49 accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.direction_update_settings('voice-abai', '{"topic_review_hours": 0}'::jsonb, 'akimat', false);
    v_fail := v_fail || 'topic_review_hours = 0 accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.direction_update_settings('voice-abai', '{"topic_review_direct": "yes"}'::jsonb, 'akimat', false);
    v_fail := v_fail || 'topic_review_direct = "yes" accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  if v_waste_slug is not null then
    begin
      perform public.direction_update_settings(v_waste_slug, '{"topic_review_hours": 4}'::jsonb, 'akimat', false);
      v_fail := v_fail || 'topic_review_hours accepted for waste_sites'::text;
    exception when sqlstate 'P0001' then null;
    end;
  end if;
  begin
    perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.6, 10.0, null, 'тест', 'telegram', 'resident', false,
                                       null, 'robot', null);
    v_fail := v_fail || 'unknown topic source accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  select settings into v_settings from public.directions where id = v_dir;
  if v_settings -> 'topic_review_hours' is distinct from '4'::jsonb
     or v_settings -> 'topic_review_direct' is distinct from 'false'::jsonb then
    v_fail := v_fail || ('settings not stored: ' || v_settings::text)::text;
  end if;

  ------------------------------------------------------------------- demo
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.7, 10.0, null, 'тест демо 1', 'telegram', 'resident', true);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 10.7, 10.0005, null, 'тест демо 2', 'telegram', 'resident', true,
                                    now() - interval '5 hours', 'model', 'high');
  v_a1 := (v_r ->> 'appeal_id')::uuid;
  perform public.voice_auto_confirm_topics();
  if not exists (select 1 from public.voice_appeals a join public.voice_problems p on p.id = a.problem_id
                 where a.id = v_a1 and a.topic_status = 'confirmed' and p.is_demo) then
    v_fail := v_fail || 'demo: pending appeal not confirmed into a demo problem'::text;
  end if;
  select count(*) into v_n from public.telegram_outbox;
  if v_n <> v_outbox_before then
    v_fail := v_fail || format('telegram_outbox grew by %s', v_n - v_outbox_before)::text;
  end if;

  ---------------------------- pending stays out of hints, trends, forecast
  -- Trends do not move when pending appeals of a topic arrive.
  select coalesce(jsonb_agg(to_jsonb(t) order by t.topic_id), '[]'::jsonb)::text into v_txt
  from public.voice_topic_trends(v_dir) t;
  for i in 1..3 loop
    perform public.voice_submit_appeal('voice-abai', v_topic2.id, 10.9, 10.0 + i * 0.0003, null, 'тест тренд', 'telegram', 'resident', false,
                                       null, 'model', 'high');
  end loop;
  if (select coalesce(jsonb_agg(to_jsonb(t) order by t.topic_id), '[]'::jsonb)::text
      from public.voice_topic_trends(v_dir) t) is distinct from v_txt then
    v_fail := v_fail || 'trends: pending appeals counted'::text;
  end if;
  -- Whether the line above can see the difference depends on live data, so
  -- the filter itself is checked too.
  if (select prosrc from pg_proc where oid = 'public.voice_topic_trends(uuid)'::regprocedure)
     not like '%topic_status = ''confirmed''%' then
    v_fail := v_fail || 'trends: no confirmed-only filter'::text;
  end if;
  -- 3 confirmed + 2 pending in one place, threshold 5: still «near systemic».
  update public.directions set settings = settings || '{"systemic_min_reports": 5}'::jsonb where id = v_dir;
  for i in 1..3 loop
    perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.8, 10.0 + i * 0.0003, null, 'тест рядом', 'telegram', 'resident', false);
  end loop;
  for i in 1..2 loop
    perform public.voice_submit_appeal('voice-abai', v_topic.id, 10.8, 10.001 + i * 0.0003, null, 'тест рядом', 'telegram', 'resident', false,
                                       null, 'model', 'high');
  end loop;
  if not exists (select 1 from public.voice_near_systemic(v_dir) n where n.topic_id = v_topic.id and n.appeals = 3) then
    v_fail := v_fail || 'near systemic: pending appeals counted (3 confirmed + 2 pending is no longer «near»)'::text;
  end if;
  select prosrc into v_txt from pg_proc where oid = 'public.direction_send_forecasts()'::regprocedure;
  if (length(v_txt) - length(replace(v_txt, 'topic_status = ''confirmed''', ''))) / length('topic_status = ''confirmed''') <> 2 then
    v_fail := v_fail || 'forecast: both voice counts must take confirmed appeals only'::text;
  end if;

  --------------------------------------- one failing appeal does not stall
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 11.0, 10.0, null, 'тест сбой', 'telegram', 'resident', false,
                                    now() - interval '6 hours', 'model', 'high');
  v_bad := (v_r ->> 'appeal_id')::uuid;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 11.1, 10.0, null, 'тест без сбоя', 'telegram', 'resident', false,
                                    now() - interval '5 hours', 'model', 'high');
  v_good := (v_r ->> 'appeal_id')::uuid;
  execute format($f$
    create function public.test_topic_review_fail() returns trigger language plpgsql as $b$
    begin
      if new.id = %L::uuid and new.topic_status = 'confirmed' then raise exception 'test failure'; end if;
      return new;
    end $b$;
    create trigger test_topic_review_fail before update on public.voice_appeals
      for each row execute function public.test_topic_review_fail();
  $f$, v_bad);
  begin
    v_n := public.voice_auto_confirm_topics();
    if v_n < 1 then v_fail := v_fail || format('failure run: confirmed %s', v_n)::text; end if;
  exception when others then
    v_fail := v_fail || ('one failing appeal stalls auto-confirm: ' || sqlerrm)::text;
  end;
  if (select topic_status from public.voice_appeals where id = v_good) <> 'confirmed' then
    v_fail := v_fail || 'failure run: the good appeal was not confirmed'::text;
  end if;
  if (select topic_status from public.voice_appeals where id = v_bad) <> 'pending' then
    v_fail := v_fail || 'failure run: the failing appeal is not pending'::text;
  end if;
  begin
    perform public.voice_auto_confirm_topics();
  exception when others then null;
  end;
  select count(*) into v_n from public.automation_log
  where rule = 'topic_auto_confirm_failed' and entity_id = v_bad
    and summary not like '%тест сбой%' and details::text not like '%тест сбой%';
  if v_n <> 1 then v_fail := v_fail || format('failure log: expected 1 row without resident text, got %s', v_n)::text; end if;
  drop trigger test_topic_review_fail on public.voice_appeals;
  drop function public.test_topic_review_fail();

  ------------------------------------- inactive topic or direction: wait
  v_r := public.voice_submit_appeal('voice-abai', v_topic2.id, 11.2, 10.0, null, 'тест', 'telegram', 'resident', false,
                                    now() - interval '5 hours', 'model', 'high');
  v_a1 := (v_r ->> 'appeal_id')::uuid;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 11.3, 10.0, null, 'тест', 'telegram', 'resident', false,
                                    now() - interval '5 hours', 'model', 'high');
  v_a2 := (v_r ->> 'appeal_id')::uuid;
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 11.4, 10.0, null, 'тест', 'telegram', 'resident', false,
                                    now() - interval '5 hours', 'model', 'high');
  v_a3 := (v_r ->> 'appeal_id')::uuid;
  update public.voice_topics set is_active = false where id = v_topic2.id;
  update public.directions set is_active = false where id = v_dir;
  perform public.voice_auto_confirm_topics();
  if (select topic_status from public.voice_appeals where id = v_a3) <> 'pending' then
    v_fail := v_fail || 'inactive direction: appeal was auto-confirmed'::text;
  end if;
  update public.directions set is_active = true where id = v_dir;
  perform public.voice_auto_confirm_topics();
  if (select topic_status from public.voice_appeals where id = v_a1) <> 'pending' then
    v_fail := v_fail || 'inactive topic: appeal was auto-confirmed'::text;
  end if;
  if (select topic_status from public.voice_appeals where id = v_a2) <> 'confirmed' then
    v_fail := v_fail || 'active topic next to an inactive one: not auto-confirmed'::text;
  end if;
  update public.voice_topics set is_active = true where id = v_topic2.id;

  -------------------------------------------------------------- privileges
  select count(*) into v_n
  from unnest(array[
    'public.voice_attach_appeal(uuid)',
    'public.voice_submit_appeal(text, uuid, double precision, double precision, text, text, text, text, boolean, timestamptz, text, text)',
    'public.voice_confirm_topic(uuid, uuid, text, boolean)',
    'public.voice_auto_confirm_topics()',
    'public.direction_update_settings(text, jsonb, text, boolean)',
    'public.voice_near_systemic(uuid)',
    'public.voice_topic_trends(uuid)',
    'public.direction_send_forecasts()'
  ]) f, unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, f, 'execute');
  if v_n <> 0 then v_fail := v_fail || format('anon/authenticated can execute %s functions', v_n)::text; end if;
  if not exists (select 1 from cron.job where jobname = 'voice-topic-review'
                 and schedule = '*/5 * * * *' and command = 'select public.voice_auto_confirm_topics()') then
    v_fail := v_fail || 'cron job voice-topic-review missing'::text;
  end if;

  if cardinality(v_fail) > 0 then
    raise exception 'VOICE_TOPIC_REVIEW_TEST_FAILED: %', array_to_string(v_fail, ' ;; ');
  end if;
  raise exception 'VOICE_TOPIC_REVIEW_TEST_PASSED';
end;
$test$;
