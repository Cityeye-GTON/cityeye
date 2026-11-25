-- Tests for the photo «после» on a resolved district problem
-- (20261126100000_voice_problem_after_photo.sql).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'AFTER_PHOTO_TEST_PASSED',
-- so every row it creates is rolled back. Any other error is a failure.
-- Fixtures have no Telegram watchers, and the test checks that
-- telegram_outbox did not grow.

do $test$
declare
  v_dir uuid;
  v_topic uuid;
  v_service uuid;
  v_problem uuid;
  v_problem2 uuid;
  v_problem3 uuid;
  v_appeal uuid;
  v_t jsonb;
  v_s jsonb;
  v_r jsonb;
  v_outbox_before bigint;
  v_failed boolean;
  v_photo constant text :=
    'https://dvwfjpqbnusjegwtpyau.supabase.co/storage/v1/object/public/reports-images/after-test-0001.jpg';
begin
  select count(*) into v_outbox_before from public.telegram_outbox;

  select id into v_dir from public.directions where slug = 'voice-abai';
  select t.id, t.service_id into v_topic, v_service
  from public.voice_topics t
  where t.direction_id = v_dir and t.service_id is not null
  limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';

  -- 1. Resolve with a valid photo: stored, logged, shown on the status page.
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_dir, v_topic, 50.41, 80.22, 'ТЕСТ-ФОТО', 'web', true, now() - interval '2 days')
  returning id into v_appeal;
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_dir, v_topic, v_service, 50.41, 80.22, 1, true, now() + interval '10 days', now() - interval '1 day')
  returning id into v_problem;
  update public.voice_appeals set problem_id = v_problem where id = v_appeal;
  v_t := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);

  v_s := public.ticket_status(v_t ->> 'code', (v_t ->> 'secret')::uuid);
  assert v_s -> 'photo_after' = 'null'::jsonb, 'no photo before resolving';

  v_r := public.voice_resolve_problem(v_problem, 'Отремонтировано', 'service', false, v_photo);
  assert v_r ->> 'status' = 'resolved', 'resolved with a photo';
  assert (select after_photo_url from public.voice_problems where id = v_problem) = v_photo, 'photo stored';
  assert (select details ->> 'after_photo_url' from public.automation_log
          where entity_id = v_problem and rule = 'problem_resolved') = v_photo, 'photo in the log row';

  v_s := public.ticket_status(v_t ->> 'code', (v_t ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'resolved', 'status page: resolved';
  assert v_s ->> 'photo_after' = v_photo, 'status page: photo_after, got ' || coalesce(v_s ->> 'photo_after', 'null');

  -- 2. An URL from elsewhere is refused and nothing changes.
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.42, 80.23, 1, true, now() + interval '10 days')
  returning id into v_problem2;
  begin
    perform public.voice_resolve_problem(v_problem2, 'Сделано', 'service', false, 'https://example.com/a.jpg');
    v_failed := false;
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'foreign URL refused';
  begin
    perform public.voice_resolve_problem(
      v_problem2, 'Сделано', 'service', false,
      'https://dvwfjpqbnusjegwtpyau.supabase.co/storage/v1/object/public/reports-images/../x.jpg?a=1');
    v_failed := false;
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'URL with a path or query refused';
  assert (select status from public.voice_problems where id = v_problem2) = 'open', 'still open after a refusal';

  -- The column itself has the same rule.
  begin
    update public.voice_problems set after_photo_url = 'https://example.com/a.jpg' where id = v_problem2;
    v_failed := false;
  exception when check_violation then
    v_failed := true;
  end;
  assert v_failed, 'check constraint refuses a foreign URL';

  -- 3. Without a photo, as every current caller does: still works.
  v_r := public.voice_resolve_problem(p_problem_id => v_problem2, p_note => 'Сделано',
                                      p_actor_role => 'service', p_via_demo => false);
  assert v_r ->> 'status' = 'resolved', 'resolved without a photo';
  assert (select after_photo_url from public.voice_problems where id = v_problem2) is null, 'no photo stored';
  assert (select details from public.automation_log
          where entity_id = v_problem2 and rule = 'problem_resolved') = '{"role": "service"}'::jsonb,
    'log row unchanged without a photo';

  -- An empty string counts as no photo.
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at)
  values (v_dir, v_topic, v_service, 50.43, 80.24, 1, true, now() + interval '10 days')
  returning id into v_problem3;
  perform public.voice_resolve_problem(v_problem3, 'Сделано', 'akimat', false, '  ');
  assert (select after_photo_url from public.voice_problems where id = v_problem3) is null, 'blank photo is null';

  assert (select count(*) from public.telegram_outbox) = v_outbox_before, 'nothing queued for Telegram';

  raise exception 'AFTER_PHOTO_TEST_PASSED';
end;
$test$;
