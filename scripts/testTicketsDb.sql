-- Tests for resident ticket numbers, status and confirmation (P2, task 1).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'TICKETS_TEST_PASSED', so
-- every row it creates is rolled back. Any other error is a failure.
-- Nothing is sent to Telegram: fixtures are written directly, and the test
-- checks that telegram_outbox did not grow.

do $test$
declare
  v_voice_dir uuid;
  v_waste_dir uuid;
  v_topic uuid;
  v_service uuid;
  v_problem uuid;
  v_appeal1 uuid;
  v_appeal2 uuid;
  v_appeal uuid;
  v_site uuid;
  v_report1 uuid;
  v_report2 uuid;
  v_task uuid;
  v_had_counter boolean;
  v_site2 uuid;
  v_report3 uuid;
  v_task_old uuid;
  v_task_new uuid;
  v_t3 jsonb;
  v_site_before jsonb;
  v_t1 jsonb;
  v_t2 jsonb;
  v_t jsonb;
  v_s jsonb;
  v_codes text[] := '{}';
  v_outbox_before bigint;
  v_n integer;
  v_failed boolean;
  v_state text;
  i integer;
begin
  select count(*) into v_outbox_before from public.telegram_outbox;

  select id into v_voice_dir from public.directions where slug = 'voice-abai';
  select id into v_waste_dir from public.directions where slug = 'waste-konaev';
  assert v_voice_dir is not null and v_waste_dir is not null, 'both pilot territories exist';

  select t.id, t.service_id into v_topic, v_service
  from public.voice_topics t
  where t.direction_id = v_voice_dir and t.service_id is not null
  limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';

  ------------------------------------------------------------------ codes
  assert public.ticket_normalize_code('АБ-0001') = 'АБ-0001', 'normalize: canonical';
  assert public.ticket_normalize_code('аб-0001') = 'АБ-0001', 'normalize: lower Cyrillic';
  assert public.ticket_normalize_code('ab0001') = 'АБ-0001', 'normalize: Latin, no dash';
  assert public.ticket_normalize_code(' AB-1 ') = 'АБ-0001', 'normalize: short number, spaces';
  assert public.ticket_normalize_code('kn-0315') = 'КН-0315', 'normalize: Latin KN';
  assert public.ticket_normalize_code('КН12345') = 'КН-12345', 'normalize: five digits';
  assert public.ticket_normalize_code('KH-0315') = 'КН-0315', 'normalize: Latin H as Н';
  assert public.ticket_normalize_code('kh0315') = 'КН-0315', 'normalize: Latin kh';
  assert public.ticket_normalize_code('XX-0001') is null, 'normalize: unknown prefix';
  assert public.ticket_normalize_code('АБ-') is null, 'normalize: no number';
  assert public.ticket_normalize_code(null) is null, 'normalize: null';

  ------------------------------------------------------------- voice issue
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, address, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.41, 80.22, 'ТЕСТ-АДРЕС ЖИТЕЛЯ', 'ТЕСТ-ТЕКСТ ОБРАЩЕНИЯ', 'web', true, now() - interval '2 days')
  returning id into v_appeal1;
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.41, 80.22, 'второе', 'web', true, now() - interval '2 days')
  returning id into v_appeal2;

  select exists (select 1 from public.ticket_counters where territory = 'voice-abai') into v_had_counter;

  v_t1 := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal1);
  v_t2 := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal2);
  assert v_t1 ->> 'code' ~ '^АБ-[0-9]{4,}$', 'code format: ' || (v_t1 ->> 'code');
  assert (v_t1 ->> 'secret')::uuid is not null, 'secret is a uuid';
  assert split_part(v_t2 ->> 'code', '-', 2)::int = split_part(v_t1 ->> 'code', '-', 2)::int + 1,
    'two issues in a row are sequential';
  if not v_had_counter then
    assert v_t1 ->> 'code' = 'АБ-0001' and v_t2 ->> 'code' = 'АБ-0002', 'fresh territory starts at АБ-0001';
  end if;
  assert public.ticket_issue('voice-abai', 'voice_appeal', v_appeal1) = v_t1, 'issuing again returns the same ticket';
  assert (select is_demo from public.public_tickets where code = v_t1 ->> 'code'), 'is_demo copied from the appeal';

  begin
    perform public.ticket_issue('waste-konaev', 'voice_appeal', v_appeal1);
    v_failed := false;
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'issue refuses a source from another territory';

  for i in 1..50 loop
    insert into public.voice_appeals (direction_id, topic_id, body, address, source, is_demo)
    values (v_voice_dir, v_topic, 'массовое', 'адрес', 'web', true)
    returning id into v_appeal;
    v_codes := v_codes || (public.ticket_issue('voice-abai', 'voice_appeal', v_appeal) ->> 'code');
  end loop;
  select count(distinct c) into v_n from unnest(v_codes) c;
  assert v_n = 50, '50 issues give 50 different codes';

  ----------------------------------------------------------- voice status
  assert public.ticket_status('АБ-99999999', null) is null, 'unknown code: null';
  assert public.ticket_status(v_t1 ->> 'code', gen_random_uuid()) is null, 'wrong secret: same as not found';

  v_s := public.ticket_status(v_t1 ->> 'code', null);
  assert (select array_agg(k order by k) from jsonb_object_keys(v_s) k) = array['code', 'stage', 'updated_at'],
    'status without secret has only code, stage, updated_at: ' || v_s::text;
  assert v_s ->> 'stage' = 'received', 'ungrouped appeal is received';

  v_s := public.ticket_status(lower(replace(replace(v_t1 ->> 'code', 'АБ', 'ab'), '-', '')), (v_t1 ->> 'secret')::uuid);
  assert v_s is not null and v_s ->> 'code' = v_t1 ->> 'code', 'Latin code without dash finds the ticket';
  assert (select array_agg(k order by k) from jsonb_object_keys(v_s) k)
    = array['can_confirm', 'code', 'due_at', 'kind', 'photo_after', 'service', 'stage', 'steps'],
    'full status keys: ' || v_s::text;
  assert v_s ->> 'kind' = 'voice_appeal', 'kind';
  assert jsonb_array_length(v_s -> 'steps') = 1 and v_s -> 'steps' -> 0 ->> 'stage' = 'received', 'one step: received';

  begin
    perform public.ticket_confirm(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid, false);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0001', 'confirm before resolution: P0001, got ' || coalesce(v_state, 'no error');

  -- The appeal is grouped into a problem with a service.
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_voice_dir, v_topic, v_service, 50.41, 80.22, 2, true, now() + interval '10 days', now() - interval '1 day 12 hours')
  returning id into v_problem;
  update public.voice_appeals set problem_id = v_problem where id in (v_appeal1, v_appeal2);

  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'assigned', 'grouped with a service: assigned, got ' || (v_s ->> 'stage');
  assert v_s ->> 'service' is not null, 'service is named';
  assert v_s ->> 'due_at' is not null, 'due date is shown';
  assert (select array_agg(e ->> 'stage' order by ord) from jsonb_array_elements(v_s -> 'steps') with ordinality as x(e, ord))
    = array['received', 'grouped', 'assigned'], 'steps so far: ' || (v_s -> 'steps')::text;
  assert v_s::text not like '%ТЕСТ-ТЕКСТ%' and v_s::text not like '%ТЕСТ-АДРЕС%', 'no appeal text or address';
  assert v_s::text not like '%chat_id%' and v_s::text not like '%' || v_appeal1::text || '%', 'no chat ids or internal ids';

  update public.voice_problems set in_progress_at = now() - interval '1 day' where id = v_problem;
  insert into public.voice_problem_updates (problem_id, note, started, author_role, created_at)
  values (v_problem, 'Бригада выехала', false, 'service', now() - interval '20 hours');
  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'in_progress', 'in progress';
  assert v_s::text like '%Бригада выехала%', 'service comment is shown';
  assert not (v_s ->> 'can_confirm')::boolean, 'cannot confirm while in progress';

  update public.voice_problems
  set status = 'resolved', resolved_at = now() - interval '1 hour', resolution_note = 'Яму заделали'
  where id = v_problem;
  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'resolved', 'resolved';
  assert (v_s ->> 'can_confirm')::boolean, 'can confirm right after resolution';
  assert v_s::text like '%Яму заделали%', 'resolution note is shown';

  begin
    perform public.ticket_confirm(v_t1 ->> 'code', gen_random_uuid(), false);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0002', 'confirm with a wrong secret: not found, got ' || coalesce(v_state, 'no error');

  v_t := public.ticket_confirm(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid, false);
  assert v_t = '{"stage": "reopened"}'::jsonb, '«Нет» reopens: ' || v_t::text;
  assert (select status = 'open' and due_at between now() + interval '7 days' - interval '1 minute'
                                              and now() + interval '7 days' + interval '1 minute'
          from public.voice_problems where id = v_problem), 'problem is open again with a 7-day due date';
  assert exists (select 1 from public.voice_problem_updates where problem_id = v_problem and author_role = 'resident'),
    'problem update is written';
  assert exists (select 1 from public.automation_log
                 where rule = 'resident_reopened' and entity_type = 'voice_problem' and entity_id = v_problem),
    'automation_log has resident_reopened';
  assert (select confirm_answer = false and confirmed_at is not null and reopened_at is not null
          from public.public_tickets where code = v_t1 ->> 'code'), 'ticket remembers the answer';

  begin
    perform public.ticket_confirm(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid, true);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0001', 'second answer: P0001, got ' || coalesce(v_state, 'no error');

  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'reopened', 'status shows reopened';
  assert (select array_agg(e ->> 'stage' order by ord) from jsonb_array_elements(v_s -> 'steps') with ordinality as x(e, ord))
    @> array['resolved', 'reopened'], 'history keeps resolved and reopened: ' || (v_s -> 'steps')::text;
  assert not (v_s ->> 'can_confirm')::boolean, 'no second question';

  -- The other resident of the same problem sees it reopened too.
  v_s := public.ticket_status(v_t2 ->> 'code', null);
  assert v_s ->> 'stage' = 'reopened', 'neighbour ticket is reopened too';

  -- The service answers again: back in progress.
  -- now() is fixed inside the transaction, so the answer comes «a minute later».
  insert into public.voice_problem_updates (problem_id, note, started, author_role, created_at)
  values (v_problem, 'Переделываем', false, 'service', now() + interval '1 minute');
  assert public.ticket_status(v_t1 ->> 'code', null) ->> 'stage' = 'in_progress', 'service comment after reopen: in progress';

  -------------------------------------------------- dismissed problem
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.42, 80.23, 'отклонённое', 'web', true, now() - interval '2 days')
  returning id into v_appeal;
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo,
                                     due_at, created_at, status, dismissed_at, dismiss_reason)
  values (v_voice_dir, v_topic, v_service, 50.42, 80.23, 1, true, now() + interval '10 days',
          now() - interval '1 day', 'dismissed', now() - interval '1 hour', 'ТЕСТ-ПРИЧИНА СЛУЖЕБНАЯ')
  returning id into v_problem;
  update public.voice_appeals set problem_id = v_problem where id = v_appeal;
  v_t := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
  v_s := public.ticket_status(v_t ->> 'code', (v_t ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'closed', 'dismissed problem: closed, got ' || (v_s ->> 'stage');
  assert not (v_s ->> 'can_confirm')::boolean, 'dismissed problem: no question';
  assert not (v_s -> 'steps' @> '[{"stage": "resolved"}]'::jsonb), 'dismissed problem: no resolved step';
  assert v_s::text not like '%ТЕСТ-ПРИЧИНА%', 'dismiss reason stays with staff';
  assert public.ticket_status(v_t ->> 'code', null) ->> 'stage' = 'closed', 'dismissed problem: closed without secret';
  begin
    perform public.ticket_confirm(v_t ->> 'code', (v_t ->> 'secret')::uuid, false);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0001', 'confirm on a dismissed problem: P0001, got ' || coalesce(v_state, 'no error');
  assert (select status from public.voice_problems where id = v_problem) = 'dismissed', 'dismissed problem stays dismissed';

  ------------------------------------------------------------------ waste
  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  values (v_waste_dir, 'TEST-TICKET', 'ТЕСТ-ПЛОЩАДКА', 43.86, 77.06, true)
  returning id into v_site;
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url, created_at)
  values (v_site, 'overflowing', 'resident', 'https://example.test/before.jpg', now() - interval '1 day')
  returning id into v_report1;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at)
  values (v_site, 'https://example.test/before.jpg', now() + interval '1 day', now() - interval '1 day')
  returning id into v_task;
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url, created_at)
  values (v_site, 'overflowing', 'resident', 'https://example.test/before.jpg', now() - interval '20 hours')
  returning id into v_report2;

  v_t1 := public.ticket_issue('waste-konaev', 'waste_report', v_report1);
  v_t2 := public.ticket_issue('waste-konaev', 'waste_report', v_report2);
  assert v_t1 ->> 'code' ~ '^КН-[0-9]{4,}$', 'waste code format: ' || (v_t1 ->> 'code');
  assert (select is_demo from public.public_tickets where code = v_t1 ->> 'code'), 'is_demo copied from the site';

  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'kind' = 'waste_report' and v_s ->> 'stage' = 'assigned', 'waste: assigned, got ' || (v_s ->> 'stage');
  assert v_s ->> 'service' is not null, 'waste: service named';
  assert v_s::text not like '%ТЕСТ-ПЛОЩАДКА%', 'waste: no address';
  v_s := public.ticket_status(v_t2 ->> 'code', (v_t2 ->> 'secret')::uuid);
  assert v_s -> 'steps' @> '[{"stage": "grouped"}]'::jsonb, 'second report joined the task: grouped step';

  update public.waste_tasks set accepted_at = now() - interval '10 hours' where id = v_task;
  assert public.ticket_status(v_t1 ->> 'code', null) ->> 'stage' = 'in_progress', 'waste: in progress';

  update public.waste_tasks
  set status = 'done', after_photo_url = 'https://example.test/after.jpg', after_photo_at = now() - interval '3 hours',
      closed_at = now() - interval '2 hours'
  where id = v_task;
  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'resolved' and (v_s ->> 'can_confirm')::boolean, 'waste: resolved, can confirm';
  assert v_s ->> 'photo_after' = 'https://example.test/after.jpg', 'waste: photo after';

  v_t := public.ticket_confirm(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid, true);
  assert v_t = '{"stage": "resolved"}'::jsonb, '«Да» keeps resolved: ' || v_t::text;
  assert (select status from public.waste_tasks where id = v_task) = 'done', '«Да» leaves the task done';

  v_t := public.ticket_confirm(lower(v_t2 ->> 'code'), (v_t2 ->> 'secret')::uuid, false);
  assert v_t = '{"stage": "reopened"}'::jsonb, 'waste «Нет» reopens: ' || v_t::text;
  assert (select status = 'open' and closed_at is null from public.waste_tasks where id = v_task), 'task is open again';
  assert exists (select 1 from public.automation_log
                 where rule = 'resident_reopened' and entity_type = 'waste_task' and entity_id = v_task),
    'waste: automation_log has resident_reopened';
  v_s := public.ticket_status(v_t1 ->> 'code', (v_t1 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'reopened' and v_s ->> 'photo_after' is null, 'first waste ticket sees the reopen';
  -- The normal reopen keeps its single 'reopened' step (from the log).
  v_s := public.ticket_status(v_t2 ->> 'code', (v_t2 ->> 'secret')::uuid);
  assert (select count(*) from jsonb_array_elements(v_s -> 'steps') e where e ->> 'stage' = 'reopened') = 1,
    'normal waste reopen: one reopened step, got ' || (v_s -> 'steps')::text;
  -- Done again (closed at the same moment as the answer inside this
  -- transaction): «решено» again, no extra step for the earlier «Нет».
  update public.waste_tasks set status = 'done', closed_at = now() where id = v_task;
  v_s := public.ticket_status(v_t2 ->> 'code', (v_t2 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'resolved', 'reopened task done again: resolved, got ' || (v_s ->> 'stage');
  assert (select count(*) from jsonb_array_elements(v_s -> 'steps') e where e ->> 'stage' = 'reopened') = 1,
    'done again: still one reopened step';

  -- «Нет» on an old done task while the site already has a newer active task:
  -- no reopen (one active task per site), the answer is kept, staff see it on
  -- the active task, the site itself is not changed.
  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  values (v_waste_dir, 'TEST-TICKET-2', 'ТЕСТ-ПЛОЩАДКА-2', 43.861, 77.061, true)
  returning id into v_site2;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at)
  values (v_site2, 'https://example.test/before.jpg', now() + interval '1 day', now() - interval '2 days')
  returning id into v_task_old;
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url, created_at)
  values (v_site2, 'overflowing', 'resident', 'https://example.test/before.jpg', now() - interval '47 hours')
  returning id into v_report3;
  update public.waste_tasks
  set status = 'done', after_photo_url = 'https://example.test/after.jpg', after_photo_at = now() - interval '26 hours',
      closed_at = now() - interval '25 hours'
  where id = v_task_old;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at)
  values (v_site2, 'https://example.test/before2.jpg', now() + interval '1 day', now() - interval '1 hour')
  returning id into v_task_new;
  v_t3 := public.ticket_issue('waste-konaev', 'waste_report', v_report3);
  v_s := public.ticket_status(v_t3 ->> 'code', (v_t3 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'resolved' and (v_s ->> 'can_confirm')::boolean, 'old-task ticket: resolved, can confirm';
  v_site_before := (select to_jsonb(s) from public.waste_sites s where id = v_site2);

  v_t := public.ticket_confirm(v_t3 ->> 'code', (v_t3 ->> 'secret')::uuid, false);
  assert v_t = '{"stage": "reopened"}'::jsonb, '«Нет» with an active task: reopened, got ' || v_t::text;
  v_s := public.ticket_status(v_t3 ->> 'code', (v_t3 ->> 'secret')::uuid);
  assert v_s ->> 'stage' = 'reopened', 'status page: reopened, got ' || (v_s ->> 'stage');
  assert not (v_s ->> 'can_confirm')::boolean, 'status page: no second question';
  assert v_s -> 'due_at' = 'null'::jsonb, 'the old task''s deadline is not shown';
  assert v_s -> 'steps' -> -1 ->> 'stage' = 'reopened'
     and v_s -> 'steps' -> -1 ->> 'note' = 'Ваш ответ учтён. На площадке уже есть новое задание в работе.'
     and (v_s -> 'steps' -> -1 ->> 'at')::timestamptz
       = (select reopened_at from public.public_tickets where code = v_t3 ->> 'code'),
    'last step is the answer: ' || (v_s -> 'steps')::text;
  assert (select count(*) from jsonb_array_elements(v_s -> 'steps') e where e ->> 'stage' = 'reopened') = 1,
    'one reopened step';
  assert public.ticket_status(v_t3 ->> 'code', null) ->> 'stage' = 'reopened', 'open view: reopened';
  assert (select status = 'done' and closed_at is not null from public.waste_tasks where id = v_task_old), 'old task stays done';
  assert (select status <> 'done' from public.waste_tasks where id = v_task_new), 'new task still active';
  assert (select count(*) from public.waste_tasks where site_id = v_site2 and status <> 'done') = 1, 'still one active task';
  assert (select confirm_answer = false and confirmed_at is not null from public.public_tickets where code = v_t3 ->> 'code'),
    'the answer «Нет» is recorded on the ticket';
  assert exists (select 1 from public.automation_log
                 where rule = 'resident_says_unsolved' and entity_type = 'waste_task' and entity_id = v_task_new
                   and details ->> 'code' = v_t3 ->> 'code' and details ->> 'old_task_id' = v_task_old::text),
    'waste: automation_log has resident_says_unsolved on the active task';
  assert not exists (select 1 from public.automation_log
                     where rule = 'resident_reopened' and entity_id in (v_task_old, v_task_new)),
    'no resident_reopened for this site';
  assert (select to_jsonb(s) from public.waste_sites s where id = v_site2) = v_site_before, 'site row (map status) unchanged';
  v_state := null;
  begin
    perform public.ticket_confirm(v_t3 ->> 'code', (v_t3 ->> 'secret')::uuid, false);
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0001', 'second answer refused: P0001, got ' || coalesce(v_state, 'no error');

  --------------------------------------------------------------- hygiene
  assert (select count(*) from public.telegram_outbox) = v_outbox_before, 'nothing queued for Telegram';
  assert not has_function_privilege('anon', 'public.ticket_status(text, uuid)', 'execute'), 'anon cannot call ticket_status';
  assert not has_function_privilege('authenticated', 'public.ticket_issue(text, text, uuid)', 'execute'), 'authenticated cannot issue';
  assert has_function_privilege('service_role', 'public.ticket_confirm(text, uuid, boolean)', 'execute'), 'service_role can confirm';
  assert (select relrowsecurity from pg_class where oid = 'public.public_tickets'::regclass), 'RLS on public_tickets';
  assert (select relrowsecurity from pg_class where oid = 'public.ticket_counters'::regclass), 'RLS on ticket_counters';

  raise exception 'TICKETS_TEST_PASSED';
end;
$test$;
