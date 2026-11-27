-- Tests for «Поддержать проблему» (20261127100000_voice_problem_supports.sql,
-- 20261127100100_voice_support_toggle_slug.sql).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'SUPPORTS_TEST_PASSED',
-- so every row it creates is rolled back. Any other error is a failure.
-- The test checks that telegram_outbox did not grow.

do $test$
declare
  v_dir uuid;
  v_topic uuid;
  v_service uuid;
  v_problem uuid;
  v_problem2 uuid;
  v_closed uuid;
  v_dismissed uuid;
  v_extra uuid;
  v_r jsonb;
  v_outbox_before bigint;
  v_code text;
  v_n integer;
  i integer;
  -- 64 lowercase hex characters, as the API sends them.
  v_browser_a constant text := repeat('a', 64);
  v_browser_b constant text := repeat('b', 64);
  v_ip_1 constant text := repeat('1', 64);
  v_ip_2 constant text := repeat('2', 64);
  v_ip_3 constant text := repeat('3', 64);
begin
  select count(*) into v_outbox_before from public.telegram_outbox;

  select id into v_dir from public.directions where slug = 'voice-abai';
  select t.id, t.service_id into v_topic, v_service
  from public.voice_topics t
  where t.direction_id = v_dir and t.service_id is not null
  limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';

  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.41, 80.22, 1, true, now() + interval '10 days')
  returning id into v_problem;
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.42, 80.23, 1, true, now() + interval '10 days')
  returning id into v_problem2;

  -- 1. First support: count 1, supported.
  v_r := public.voice_support_toggle(v_problem, v_browser_a, v_ip_1, true);
  assert (v_r ->> 'support_count')::int = 1, 'first support → 1, got ' || v_r::text;
  assert (v_r ->> 'supported')::boolean, 'first support → supported';
  assert (v_r ->> 'changed')::boolean, 'first support → changed';
  assert v_r ->> 'direction_slug' = 'voice-abai', 'slug comes back, got ' || v_r::text;

  -- 2. Same browser again: still 1, no error, no limit hit.
  v_r := public.voice_support_toggle(v_problem, v_browser_a, v_ip_1, true);
  assert (v_r ->> 'support_count')::int = 1, 'repeat → still 1, got ' || v_r::text;
  assert (v_r ->> 'supported')::boolean, 'repeat → supported';
  assert not (v_r ->> 'changed')::boolean, 'repeat → nothing changed';

  -- 3. Another browser, same address, same day → P0003.
  v_code := null;
  begin
    perform public.voice_support_toggle(v_problem, v_browser_b, v_ip_1, true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = 'P0003', 'same address same day → P0003, got ' || coalesce(v_code, 'no error');
  assert (select count(*) from public.voice_problem_supports where problem_id = v_problem) = 1, 'no row added';

  -- The other browser from another address is fine.
  v_r := public.voice_support_toggle(v_problem, v_browser_b, v_ip_2, true);
  assert (v_r ->> 'support_count')::int = 2, 'second browser, other address → 2';

  -- An old support from the same address (more than a day ago) does not block.
  update public.voice_problem_supports set created_at = now() - interval '25 hours'
  where problem_id = v_problem and supporter_hash = v_browser_b;
  delete from public.voice_problem_supports where problem_id = v_problem and supporter_hash = v_browser_a;
  v_r := public.voice_support_toggle(v_problem, repeat('c', 64), v_ip_2, true);
  assert (v_r ->> 'support_count')::int = 2, 'address free again after 24 h';

  -- 4. Hourly cap: 20 supports from one address in an hour, the 21st → P0003.
  for i in 1..20 loop
    insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
    values (v_dir, v_topic, v_service, 50.40, 80.20, 1, true, now() + interval '10 days')
    returning id into v_extra;
    v_r := public.voice_support_toggle(v_extra, lpad(to_hex(i), 64, 'd'), v_ip_3, true);
    assert (v_r ->> 'support_count')::int = 1, 'support #' || i || ' accepted';
  end loop;
  v_code := null;
  begin
    perform public.voice_support_toggle(v_problem2, repeat('e', 64), v_ip_3, true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = 'P0003', '21st support in an hour → P0003, got ' || coalesce(v_code, 'no error');
  assert (select count(*) from public.voice_problem_supports where problem_id = v_problem2) = 0, '21st not stored';

  -- 5. Removing: back to 0 for that browser; removing does not count against limits.
  v_r := public.voice_support_toggle(v_problem2, v_browser_a, v_ip_1, true);
  assert (v_r ->> 'support_count')::int = 1, 'problem2 supported';
  v_r := public.voice_support_toggle(v_problem2, v_browser_a, v_ip_3, false);
  assert (v_r ->> 'support_count')::int = 0, 'removed → 0, got ' || v_r::text;
  assert not (v_r ->> 'supported')::boolean, 'removed → not supported';
  assert (v_r ->> 'changed')::boolean, 'removed → changed';

  -- 6. Removing a support that does not exist: 0, no error.
  v_r := public.voice_support_toggle(v_problem2, v_browser_b, v_ip_2, false);
  assert (v_r ->> 'support_count')::int = 0, 'remove nonexistent → 0';
  assert not (v_r ->> 'supported')::boolean, 'remove nonexistent → not supported';
  assert not (v_r ->> 'changed')::boolean, 'remove nonexistent → nothing changed';

  -- 7. Closed problems (resolved or dismissed) → P0011.
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.44, 80.25, 1, true, now() + interval '10 days')
  returning id into v_closed;
  perform public.voice_resolve_problem(v_closed, 'Сделано', 'service', false);
  v_code := null;
  begin
    perform public.voice_support_toggle(v_closed, repeat('f', 64), repeat('4', 64), true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = 'P0011', 'resolved problem → P0011, got ' || coalesce(v_code, 'no error');

  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.45, 80.26, 1, true, now() + interval '10 days')
  returning id into v_dismissed;
  update public.voice_problems set status = 'dismissed', dismissed_at = now(), dismiss_reason = 'Тест'
  where id = v_dismissed;
  v_code := null;
  begin
    perform public.voice_support_toggle(v_dismissed, repeat('f', 64), repeat('4', 64), true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = 'P0011', 'dismissed problem → P0011, got ' || coalesce(v_code, 'no error');

  -- 8. Unknown problem → P0002.
  v_code := null;
  begin
    perform public.voice_support_toggle(gen_random_uuid(), repeat('f', 64), repeat('4', 64), true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = 'P0002', 'unknown problem → P0002, got ' || coalesce(v_code, 'no error');

  -- 9. Bad hashes → 22023.
  v_code := null;
  begin
    perform public.voice_support_toggle(v_problem2, 'not-a-hash', v_ip_1, true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = '22023', 'bad supporter hash → 22023, got ' || coalesce(v_code, 'no error');
  v_code := null;
  begin
    perform public.voice_support_toggle(v_problem2, v_browser_a, upper(v_ip_1 || 'a'), true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = '22023', 'bad ip hash → 22023, got ' || coalesce(v_code, 'no error');
  v_code := null;
  begin
    perform public.voice_support_toggle(v_problem2, repeat('A', 64), v_ip_1, true);
  exception when others then
    v_code := sqlstate;
  end;
  assert v_code = '22023', 'uppercase hash → 22023, got ' || coalesce(v_code, 'no error');

  -- 10. Counts for a list of problems.
  select count(*) into v_n
  from public.voice_support_counts(array[v_problem, v_problem2, v_closed]) c;
  assert v_n <= 3, 'at most one row per problem';
  assert (select c.support_count from public.voice_support_counts(array[v_problem, v_problem2]) c
          where c.problem_id = v_problem) = 2, 'counts: problem has 2';
  assert coalesce((select c.support_count from public.voice_support_counts(array[v_problem2]) c
                   where c.problem_id = v_problem2), 0) = 0, 'counts: problem2 has 0';

  -- 11. Grants: only service_role may call; the table is closed.
  assert not has_function_privilege('anon', 'public.voice_support_toggle(uuid, text, text, boolean)', 'execute'), 'anon cannot toggle';
  assert not has_function_privilege('authenticated', 'public.voice_support_toggle(uuid, text, text, boolean)', 'execute'), 'authenticated cannot toggle';
  assert has_function_privilege('service_role', 'public.voice_support_toggle(uuid, text, text, boolean)', 'execute'), 'service_role can toggle';
  assert not has_function_privilege('anon', 'public.voice_support_counts(uuid[])', 'execute'), 'anon cannot count';
  assert not has_function_privilege('authenticated', 'public.voice_support_counts(uuid[])', 'execute'), 'authenticated cannot count';
  assert has_function_privilege('service_role', 'public.voice_support_counts(uuid[])', 'execute'), 'service_role can count';
  assert not has_table_privilege('anon', 'public.voice_problem_supports', 'select'), 'anon cannot read the table';
  assert not has_table_privilege('authenticated', 'public.voice_problem_supports', 'select'), 'authenticated cannot read the table';
  assert not has_table_privilege('anon', 'public.voice_problem_supports', 'insert'), 'anon cannot write the table';
  assert (select relrowsecurity from pg_class where oid = 'public.voice_problem_supports'::regclass), 'RLS on';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'voice_problem_supports') = 0, 'no policies';

  assert (select count(*) from public.telegram_outbox) = v_outbox_before, 'nothing queued for Telegram';

  raise exception 'SUPPORTS_TEST_PASSED';
end;
$test$;
