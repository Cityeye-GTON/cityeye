-- Tests: rules «topic + district → service» (AI intake and routing, task 5).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'VOICE_ROUTING_TEST_PASSED',
-- so every row it creates is rolled back. Any other error is a failure;
-- 'VOICE_ROUTING_TEST_FAILED' lists every check that did not hold.
--
-- Points are near lat 20 / lng 20, far from Abai, and 0.1° (~11 km) apart, so
-- no real problem is near them. Each point goes to the district whose centre is
-- nearest; the test reads that district rather than assuming it. Live rules of
-- the topic are moved aside at the start and come back with the rollback.
-- No message goes to Telegram: the outbox is counted at the start and the end.

do $test$
declare
  v_dir uuid;
  v_topic public.voice_topics%rowtype;
  v_topic_service public.voice_services%rowtype;
  v_rule_service public.voice_services%rowtype;
  v_third_service public.voice_services%rowtype;
  v_district uuid;
  v_other_district uuid;
  v_foreign_service uuid;
  v_foreign_direction uuid;
  v_outbox_before integer;
  v_r jsonb;
  v_p1 uuid;
  v_p2 uuid;
  v_n integer;
  v_fail text[] := '{}';
begin
  ---------------------------------------------------------------- setup
  select id into v_dir from public.directions where slug = 'voice-abai';
  assert v_dir is not null, 'voice-abai exists';
  -- A topic no live rule mentions, so the test sees only its own rules.
  select * into v_topic from public.voice_topics t
  where t.direction_id = v_dir and t.is_active and t.service_id is not null
    and not exists (select 1 from public.voice_routing_rules r where r.topic_id = t.id)
  order by t.name limit 1;
  assert v_topic.id is not null, 'voice-abai has a topic with a service and no rules';
  select * into v_topic_service from public.voice_services where id = v_topic.service_id;
  -- The rule's service has another deadline when there is one, so the deadline check means something.
  select * into v_rule_service from public.voice_services
  where direction_id = v_dir and id <> v_topic_service.id
  order by (deadline_days = v_topic_service.deadline_days), name limit 1;
  select * into v_third_service from public.voice_services
  where direction_id = v_dir and id not in (v_topic_service.id, v_rule_service.id) order by name limit 1;
  assert v_rule_service.id is not null and v_third_service.id is not null, 'voice-abai has three services';

  v_district := public.voice_find_district(v_dir, 20.0, 20.0, null);
  assert v_district is not null, 'a district is found for the test points';
  assert public.voice_find_district(v_dir, 20.1, 20.0, null) = v_district
     and public.voice_find_district(v_dir, 20.2, 20.0, null) = v_district
     and public.voice_find_district(v_dir, 20.3, 20.0, null) = v_district, 'test points share one district';
  select id into v_other_district from public.voice_districts
  where direction_id = v_dir and id <> v_district order by sort_order, name limit 1;

  select id into v_foreign_direction from public.directions where id <> v_dir order by slug limit 1;
  insert into public.voice_services (direction_id, name, deadline_days)
  values (v_foreign_direction, 'тест чужая служба', 3)
  returning id into v_foreign_service;

  select count(*) into v_outbox_before from public.telegram_outbox;

  update public.directions
  set settings = settings || '{"systemic_min_reports": 2, "systemic_radius_m": 300, "systemic_window_days": 30}'::jsonb
  where id = v_dir;

  ------------------------------------------------- no rule: topic's service
  if public.voice_service_for(v_dir, v_topic.id, v_district) is distinct from v_topic_service.id then
    v_fail := v_fail || 'no rule: voice_service_for is not the topic service'::text;
  end if;
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 20.0, 20.0, null, 'тест 1', 'web', 'resident', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 20.0, 20.0005, null, 'тест 2', 'web', 'resident', false);
  v_p1 := (v_r ->> 'problem_id')::uuid;
  if v_p1 is null then
    v_fail := v_fail || ('no rule: no problem: ' || v_r::text)::text;
  elsif not exists (select 1 from public.voice_problems where id = v_p1 and service_id = v_topic_service.id
                    and district_id = v_district
                    and due_at = now() + make_interval(days => v_topic_service.deadline_days)) then
    v_fail := v_fail || 'no rule: problem service, district or deadline is wrong'::text;
  end if;

  ------------------------------------------------------- rule: rule's service
  v_r := public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_rule_service.id, 'akimat', false);
  if not coalesce((v_r ->> 'changed')::boolean, false) or v_r ->> 'service_id' is distinct from v_rule_service.id::text then
    v_fail := v_fail || ('set: answer ' || v_r::text)::text;
  end if;
  if not exists (select 1 from public.voice_routing_rules where direction_id = v_dir and topic_id = v_topic.id
                 and district_id = v_district and service_id = v_rule_service.id) then
    v_fail := v_fail || 'set: rule not stored'::text;
  end if;
  if not exists (select 1 from public.automation_log where direction_id = v_dir and rule = 'routing_rule_changed'
                 and not is_automatic and created_at = now()
                 and details ->> 'topic_id' = v_topic.id::text and details ->> 'district_id' = v_district::text
                 and details ->> 'from_service_id' is null and details ->> 'to_service_id' = v_rule_service.id::text
                 and details ->> 'role' = 'akimat' and summary like '%' || v_rule_service.name || '%') then
    v_fail := v_fail || 'set: routing_rule_changed log missing or wrong'::text;
  end if;
  -- The same value again changes nothing and logs nothing.
  v_r := public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_rule_service.id, 'akimat', false);
  if coalesce((v_r ->> 'changed')::boolean, true) then
    v_fail := v_fail || ('set again: changed ' || v_r::text)::text;
  end if;
  select count(*) into v_n from public.automation_log
  where direction_id = v_dir and rule = 'routing_rule_changed' and created_at = now();
  if v_n <> 1 then v_fail := v_fail || format('set again: %s log rows, expected 1', v_n)::text; end if;

  if public.voice_service_for(v_dir, v_topic.id, v_district) is distinct from v_rule_service.id then
    v_fail := v_fail || 'rule: voice_service_for is not the rule service'::text;
  end if;
  if public.voice_service_for(v_dir, v_topic.id, null) is distinct from v_topic_service.id then
    v_fail := v_fail || 'no district: voice_service_for is not the topic service'::text;
  end if;
  if public.voice_service_for(v_dir, v_topic.id, v_other_district) is distinct from v_topic_service.id then
    v_fail := v_fail || 'other district: voice_service_for is not the topic service'::text;
  end if;

  perform public.voice_submit_appeal('voice-abai', v_topic.id, 20.1, 20.0, null, 'тест 3', 'web', 'resident', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 20.1, 20.0005, null, 'тест 4', 'web', 'resident', false);
  v_p2 := (v_r ->> 'problem_id')::uuid;
  if v_p2 is null then
    v_fail := v_fail || ('rule: no problem: ' || v_r::text)::text;
  elsif not exists (select 1 from public.voice_problems where id = v_p2 and service_id = v_rule_service.id
                    and due_at = now() + make_interval(days => v_rule_service.deadline_days)) then
    v_fail := v_fail || 'rule: problem is not at the rule service with its deadline'::text;
  end if;
  -- An appeal joining the problem made before the rule leaves it where it was.
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 20.0, 20.001, null, 'тест 5', 'web', 'resident', false);
  if not exists (select 1 from public.voice_problems where id = v_p1 and service_id = v_topic_service.id and appeal_count = 3) then
    v_fail := v_fail || 'rule: open problem made before the rule moved or did not take the appeal'::text;
  end if;

  ------------------------------------- change and delete keep open problems
  v_r := public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_third_service.id, 'akimat', false);
  if not exists (select 1 from public.automation_log where direction_id = v_dir and rule = 'routing_rule_changed'
                 and details ->> 'from_service_id' = v_rule_service.id::text
                 and details ->> 'to_service_id' = v_third_service.id::text) then
    v_fail := v_fail || 'change: log missing'::text;
  end if;
  if (select service_id from public.voice_problems where id = v_p2) is distinct from v_rule_service.id
     or (select due_at from public.voice_problems where id = v_p2) is distinct from now() + make_interval(days => v_rule_service.deadline_days) then
    v_fail := v_fail || 'change: open problem changed service or deadline'::text;
  end if;
  v_r := public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, null, 'akimat', false);
  if exists (select 1 from public.voice_routing_rules where direction_id = v_dir and topic_id = v_topic.id and district_id = v_district) then
    v_fail := v_fail || 'delete: rule still there'::text;
  end if;
  if not coalesce((v_r ->> 'changed')::boolean, false) or v_r ->> 'service_id' is not null then
    v_fail := v_fail || ('delete: answer ' || v_r::text)::text;
  end if;
  if not exists (select 1 from public.automation_log where direction_id = v_dir and rule = 'routing_rule_changed'
                 and details ->> 'from_service_id' = v_third_service.id::text
                 and details ->> 'to_service_id' is null) then
    v_fail := v_fail || 'delete: log missing'::text;
  end if;
  if (select service_id from public.voice_problems where id = v_p2) is distinct from v_rule_service.id then
    v_fail := v_fail || 'delete: open problem changed service'::text;
  end if;
  -- New appeals still join the open problem at its service.
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 20.1, 20.001, null, 'тест 6', 'web', 'resident', false);
  if not exists (select 1 from public.voice_problems where id = v_p2 and service_id = v_rule_service.id and appeal_count = 3) then
    v_fail := v_fail || 'delete: appeal did not join the open problem at its service'::text;
  end if;
  -- New problems after the delete go to the topic's service.
  perform public.voice_submit_appeal('voice-abai', v_topic.id, 20.2, 20.0, null, 'тест 7', 'web', 'resident', false);
  v_r := public.voice_submit_appeal('voice-abai', v_topic.id, 20.2, 20.0005, null, 'тест 8', 'web', 'resident', false);
  if not exists (select 1 from public.voice_problems where id = (v_r ->> 'problem_id')::uuid
                 and service_id = v_topic_service.id
                 and due_at = now() + make_interval(days => v_topic_service.deadline_days)) then
    v_fail := v_fail || ('delete: new problem is not at the topic service: ' || v_r::text)::text;
  end if;
  -- Deleting a rule that is not there changes nothing.
  v_r := public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, null, 'akimat', false);
  if coalesce((v_r ->> 'changed')::boolean, true) then
    v_fail := v_fail || ('delete again: changed ' || v_r::text)::text;
  end if;

  ------------------------------------------------------------ rights/errors
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_foreign_service, 'akimat', false);
    v_fail := v_fail || 'service of another direction accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', gen_random_uuid(), v_district, v_rule_service.id, 'akimat', false);
    v_fail := v_fail || 'unknown topic accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, gen_random_uuid(), v_rule_service.id, 'akimat', false);
    v_fail := v_fail || 'unknown district accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, null, v_rule_service.id, 'akimat', false);
    v_fail := v_fail || 'rule without a district accepted'::text;
  exception when sqlstate 'P0001' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_rule_service.id, 'operator', false);
    v_fail := v_fail || 'operator changed a rule'::text;
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_rule_service.id, 'service', false);
    v_fail := v_fail || 'service changed a rule'::text;
  exception when sqlstate '42501' then null;
  end;
  -- Rules have no demo copy: a demo visitor never changes them, even with the demo on.
  update public.directions set settings = settings || '{"demo_enabled": true}'::jsonb where id = v_dir;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, v_rule_service.id, 'akimat', true);
    v_fail := v_fail || 'demo akimat changed a rule'::text;
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.voice_routing_set_rule('voice-abai', v_topic.id, v_district, null, 'akimat', true);
    v_fail := v_fail || 'demo akimat removed a rule'::text;
  exception when sqlstate '42501' then null;
  end;
  if exists (select 1 from public.voice_routing_rules where direction_id = v_dir and topic_id = v_topic.id) then
    v_fail := v_fail || 'a refused call left a rule'::text;
  end if;
  -- A rule row of another direction's service is refused by the table as well.
  begin
    insert into public.voice_routing_rules (direction_id, topic_id, district_id, service_id)
    values (v_dir, v_topic.id, v_district, v_foreign_service);
    v_fail := v_fail || 'table took a service of another direction'::text;
  exception when foreign_key_violation then null;
  end;

  -------------------------------------------------------------- privileges
  select count(*) into v_n
  from unnest(array[
    'public.voice_service_for(uuid, uuid, uuid)',
    'public.voice_routing_set_rule(text, uuid, uuid, uuid, text, boolean)',
    'public.voice_attach_appeal(uuid)'
  ]) f, unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, f, 'execute');
  if v_n <> 0 then v_fail := v_fail || format('anon/authenticated can execute %s functions', v_n)::text; end if;
  if has_table_privilege('anon', 'public.voice_routing_rules', 'select')
     or has_table_privilege('authenticated', 'public.voice_routing_rules', 'select')
     or has_table_privilege('authenticated', 'public.voice_routing_rules', 'insert') then
    v_fail := v_fail || 'anon/authenticated can reach voice_routing_rules'::text;
  end if;

  select count(*) into v_n from public.telegram_outbox;
  if v_n <> v_outbox_before then
    v_fail := v_fail || format('telegram_outbox grew by %s', v_n - v_outbox_before)::text;
  end if;

  if cardinality(v_fail) > 0 then
    raise exception 'VOICE_ROUTING_TEST_FAILED: %', array_to_string(v_fail, ' ;; ');
  end if;
  raise exception 'VOICE_ROUTING_TEST_PASSED';
end;
$test$;
