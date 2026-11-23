-- Tests for Telegram subscriptions to a ticket's status (P2, task 5).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'SUBS_TEST_PASSED', so
-- every row it creates (tickets, subscriptions, outbox rows) is rolled back.
-- Any other error is a failure. Nothing reaches Telegram: the outbox rows this
-- test queues vanish with the rollback, before the delivery cron can see them.
-- Chat ids 9000000000xx are made up and belong to no real chat.

do $test$
declare
  c_a constant bigint := 900000000001;
  c_b constant bigint := 900000000002;
  c_c constant bigint := 900000000003;
  c_d constant bigint := 900000000004;
  c_e constant bigint := 900000000005;
  c_f constant bigint := 900000000006;
  c_g constant bigint := 900000000007;
  v_waste_dir uuid;
  v_site uuid;
  v_task_old uuid;
  v_report uuid;
  v_w jsonb;
  v_bad jsonb;
  v_good jsonb;
  v_voice_dir uuid;
  v_topic uuid;
  v_service uuid;
  v_appeal uuid;
  v_demo_appeal uuid;
  v_problem uuid;
  v_demo_problem uuid;
  v_t jsonb;
  v_demo jsonb;
  v_latin text;
  v_prefix text;
  v_r jsonb;
  v_row public.telegram_outbox%rowtype;
  v_n integer;
  v_state text;
  i integer;
begin
  select id into v_voice_dir from public.directions where slug = 'voice-abai';
  select t.id, t.service_id into v_topic, v_service
  from public.voice_topics t
  where t.direction_id = v_voice_dir and t.service_id is not null
  limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';
  assert not exists (select 1 from public.telegram_outbox where chat_id in (c_a, c_b, c_c, c_d, c_e, c_f, c_g)),
    'test chats have no outbox rows before the test';

  -- A real (non-demo) appeal and a demo one, each with a ticket.
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.41, 80.22, 'ТЕСТ-ПОДПИСКА', 'web', false, now() - interval '2 days')
  returning id into v_appeal;
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.41, 80.22, 'ТЕСТ-ДЕМО', 'web', true, now() - interval '2 days')
  returning id into v_demo_appeal;
  v_t := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
  v_demo := public.ticket_issue('voice-abai', 'voice_appeal', v_demo_appeal);
  v_latin := replace(replace(v_t ->> 'code', 'АБ', 'AB'), '-', '');
  v_prefix := left(v_t ->> 'secret', 8);

  ------------------------------------------------------------ subscribe
  assert public.ticket_subscribe(v_latin, case when v_prefix = '00000000' then '11111111' else '00000000' end, c_a) is null,
    'wrong prefix: same as not found';
  assert public.ticket_subscribe(v_latin, left(v_prefix, 7), c_a) is null, 'short prefix: null';
  assert public.ticket_subscribe(v_latin, 'zzzzzzzz', c_a) is null, 'non-hex prefix: null';
  assert public.ticket_subscribe('AB99999999', v_prefix, c_a) is null, 'unknown code: null';
  assert public.ticket_subscribe('junk', v_prefix, c_a) is null, 'junk code: null';
  assert not exists (select 1 from public.ticket_subscriptions where chat_id = c_a), 'nothing stored on failure';

  v_r := public.ticket_subscribe(v_latin, v_prefix, c_a);
  assert v_r ->> 'subscribed' = 'true', 'subscribes: ' || coalesce(v_r::text, 'null');
  assert v_r ->> 'code' = v_t ->> 'code', 'returns the canonical code';
  assert v_r ->> 'stage' = 'received', 'returns the current stage';
  assert (select array_agg(k order by k) from jsonb_object_keys(v_r) k)
    = array['can_confirm', 'code', 'stage', 'subscribed', 'updated_at'], 'only code, stage, date, can_confirm: ' || v_r::text;
  assert v_r -> 'can_confirm' = 'false'::jsonb, 'not resolved yet: can_confirm false';
  assert v_r::text not like '%ТЕСТ-ПОДПИСКА%' and v_r::text not like '%' || (v_t ->> 'secret') || '%',
    'no appeal text, no secret';

  v_r := public.ticket_subscribe(lower(v_t ->> 'code'), upper(v_prefix), c_a);
  assert v_r ->> 'subscribed' = 'true', 'subscribing again (Cyrillic code, upper prefix) is fine';
  assert (select count(*) from public.ticket_subscriptions where chat_id = c_a) = 1, 'idempotent: one row';
  assert (select last_stage from public.ticket_subscriptions where chat_id = c_a) = 'received',
    'remembers the stage the chat already knows';

  v_r := public.ticket_subscribe(v_demo ->> 'code', left(v_demo ->> 'secret', 8), c_b);
  assert v_r = '{"subscribed": false, "reason": "demo"}'::jsonb, 'demo ticket refused: ' || coalesce(v_r::text, 'null');
  assert not exists (select 1 from public.ticket_subscriptions where chat_id = c_b), 'demo: no row';

  --------------------------------------------------------------- notify
  perform public.ticket_notify_changes();
  assert not exists (select 1 from public.telegram_outbox where chat_id = c_a),
    'no change since subscribing: nothing queued';

  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_voice_dir, v_topic, v_service, 50.41, 80.22, 1, false, now() + interval '10 days', now() - interval '1 day')
  returning id into v_problem;
  update public.voice_appeals set problem_id = v_problem where id = v_appeal;

  -- A demo subscription forced in directly: the notifier must skip it anyway.
  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_voice_dir, v_topic, v_service, 50.41, 80.22, 1, true, now() + interval '10 days', now() - interval '1 day')
  returning id into v_demo_problem;
  update public.voice_appeals set problem_id = v_demo_problem where id = v_demo_appeal;
  insert into public.ticket_subscriptions (code, chat_id, last_stage) values (v_demo ->> 'code', c_b, 'received');

  perform public.ticket_notify_changes();
  select count(*) into v_n from public.telegram_outbox where chat_id = c_a;
  assert v_n = 1, 'stage change: exactly one message, got ' || v_n;
  select * into v_row from public.telegram_outbox where chat_id = c_a;
  assert v_row.body like 'Обращение ' || (v_t ->> 'code') || ': Передано службе%', 'body: ' || v_row.body;
  assert v_row.body like '%https://cityeye.cityeye-mvp.workers.dev/status/' || replace(v_t ->> 'code', 'АБ', 'AB') || '%',
    'body links to the status page: ' || v_row.body;
  assert v_row.body not like '%' || (v_t ->> 'secret') || '%' and v_row.body not like '%' || v_prefix || '%',
    'no secret in the message';
  assert v_row.reply_markup is null, 'no buttons before «Решено»';
  assert v_row.status = 'pending', 'queued as pending';
  assert (select last_stage from public.ticket_subscriptions where chat_id = c_a) = 'assigned', 'last_stage moves on';
  assert not exists (select 1 from public.telegram_outbox where chat_id = c_b), 'demo ticket skipped';
  assert (select last_stage from public.ticket_subscriptions where chat_id = c_b) = 'received', 'demo row untouched';

  perform public.ticket_notify_changes();
  select count(*) into v_n from public.telegram_outbox where chat_id = c_a;
  assert v_n = 1, 'second run: no new message, got ' || v_n;

  update public.voice_problems
  set status = 'resolved', resolved_at = now() - interval '1 hour', resolution_note = 'Сделано'
  where id = v_problem;
  perform public.ticket_notify_changes();
  perform public.ticket_notify_changes();
  select count(*) into v_n from public.telegram_outbox where chat_id = c_a;
  assert v_n = 2, 'resolved: one more message (two runs), got ' || v_n;
  select * into v_row from public.telegram_outbox where chat_id = c_a and body like '%: Решено%';
  assert v_row.id is not null, 'resolved message is queued';
  assert v_row.reply_markup = jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
      jsonb_build_object('text', 'Решено', 'callback_data', 'tc:' || v_latin || ':y'),
      jsonb_build_object('text', 'Не решено', 'callback_data', 'tc:' || v_latin || ':n')))),
    'buttons «Решено» / «Не решено»: ' || coalesce(v_row.reply_markup::text, 'null');
  assert octet_length('tc:' || v_latin || ':n') <= 64, 'callback data fits 64 bytes';

  -- Subscribing after «Решено»: the answer says can_confirm, so the bot shows the buttons.
  v_r := public.ticket_subscribe(v_latin, v_prefix, c_d);
  assert v_r ->> 'stage' = 'resolved' and v_r -> 'can_confirm' = 'true'::jsonb,
    'subscribe after resolved: stage resolved, can_confirm true: ' || coalesce(v_r::text, 'null');

  ------------------------------------------------------ confirm by chat
  begin
    perform public.ticket_confirm_by_chat(v_latin, c_b, false);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0002', 'unsubscribed chat: not found, got ' || coalesce(v_state, 'no error');
  assert (select status from public.voice_problems where id = v_problem) = 'resolved', 'problem untouched';

  v_r := public.ticket_confirm_by_chat(v_latin, c_a, false);
  assert v_r = '{"stage": "reopened"}'::jsonb, '«Не решено» reopens: ' || v_r::text;
  assert (select status from public.voice_problems where id = v_problem) = 'open', 'problem open again';
  assert (select confirm_answer = false from public.public_tickets where code = v_t ->> 'code'), 'answer stored';
  assert (select last_stage from public.ticket_subscriptions where chat_id = c_a) = 'reopened',
    'the answering chat already knows the new stage';
  perform public.ticket_notify_changes();
  select count(*) into v_n from public.telegram_outbox where chat_id = c_a;
  assert v_n = 2, 'no echo message after the answer, got ' || v_n;

  begin
    perform public.ticket_confirm_by_chat(v_latin, c_a, true);
    v_state := null;
  exception when others then
    v_state := sqlstate || ' ' || sqlerrm;
  end;
  assert v_state = 'P0001 Ответ уже принят', 'second answer refused: ' || coalesce(v_state, 'no error');

  -- The chat that subscribed after «Решено» was told the stage then; after the
  -- other chat's «Нет» it gets the reopen once.
  perform public.ticket_notify_changes();
  assert (select count(*) from public.telegram_outbox where chat_id = c_d and body like '%Возвращено в работу%') = 1,
    'late subscriber hears about the reopen once';

  ------------------------------------------- waste «Нет» with an active task
  -- Answered from the bot: the old task is not reopened, the stage is
  -- 'reopened' everywhere, last_stage is what the notifier computes, so no echo
  -- message follows; another subscriber hears about the reopen exactly once.
  select id into v_waste_dir from public.directions where slug = 'waste-konaev';
  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  -- Not demo, so the notifier handles the ticket (all rolled back).
  values (v_waste_dir, 'TEST-SUBS', 'ТЕСТ', 43.862, 77.062, false)
  returning id into v_site;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at)
  values (v_site, 'https://example.test/b.jpg', now() + interval '1 day', now() - interval '2 days')
  returning id into v_task_old;
  insert into public.waste_status_reports (site_id, status, reporter_role, photo_url, created_at)
  values (v_site, 'overflowing', 'resident', 'https://example.test/b.jpg', now() - interval '47 hours')
  returning id into v_report;
  update public.waste_tasks set status = 'done', closed_at = now() - interval '25 hours' where id = v_task_old;
  insert into public.waste_tasks (site_id, before_photo_url, due_at, created_at)
  values (v_site, 'https://example.test/b2.jpg', now() + interval '1 day', now() - interval '1 hour');
  v_w := public.ticket_issue('waste-konaev', 'waste_report', v_report);
  insert into public.ticket_subscriptions (code, chat_id, last_stage)
  values (v_w ->> 'code', c_f, 'resolved'), (v_w ->> 'code', c_g, 'resolved');
  v_r := public.ticket_confirm_by_chat(v_w ->> 'code', c_f, false);
  assert v_r = '{"stage": "reopened"}'::jsonb, 'bot «Нет» with an active task: ' || v_r::text;
  assert (select status from public.waste_tasks where id = v_task_old) = 'done', 'old task stays done';
  assert public.ticket_status(v_w ->> 'code', null) ->> 'stage' = 'reopened', 'status page: reopened';
  assert (select last_stage from public.ticket_subscriptions where chat_id = c_f) = 'reopened',
    'last_stage is what the notifier computes (no echo)';
  perform public.ticket_notify_changes();
  perform public.ticket_notify_changes();
  assert not exists (select 1 from public.telegram_outbox where chat_id = c_f),
    'no echo message to the answering chat';
  assert (select count(*) from public.telegram_outbox where chat_id = c_g) = 1
     and (select count(*) from public.telegram_outbox where chat_id = c_g and body like '%Возвращено в работу%') = 1,
    'the other subscriber gets exactly one reopened message';

  ------------------------------------------------------- notify isolation
  -- One ticket whose processing fails must not stop the others.
  insert into public.voice_appeals (direction_id, topic_id, body, source, is_demo, problem_id)
  values (v_voice_dir, v_topic, 'ТЕСТ-ИЗОЛЯЦИЯ', 'web', false, null)
  returning id into v_appeal;
  v_bad := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
  insert into public.voice_appeals (direction_id, topic_id, body, source, is_demo, problem_id)
  values (v_voice_dir, v_topic, 'ТЕСТ-ИЗОЛЯЦИЯ', 'web', false, null)
  returning id into v_appeal;
  v_good := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
  assert v_bad ->> 'code' < v_good ->> 'code', 'the failing ticket is handled first';
  -- Both chats think the stage is something else, so both would be told.
  insert into public.ticket_subscriptions (code, chat_id, last_stage)
  values (v_bad ->> 'code', c_e, 'assigned'), (v_good ->> 'code', c_e, 'assigned');
  -- A trigger (rolled back with the test) makes the first ticket fail.
  execute format($f$
    create function public.test_subs_fail() returns trigger language plpgsql as $b$
    begin
      if new.code = %L then raise exception 'test failure'; end if;
      return new;
    end $b$;
    create trigger test_subs_fail before update on public.ticket_subscriptions
      for each row execute function public.test_subs_fail();
  $f$, v_bad ->> 'code');
  perform public.ticket_notify_changes();
  assert not exists (select 1 from public.telegram_outbox where chat_id = c_e and body like '%' || (v_bad ->> 'code') || '%'),
    'failing ticket: nothing queued';
  assert exists (select 1 from public.telegram_outbox where chat_id = c_e and body like '%' || (v_good ->> 'code') || '%'),
    'the next ticket is still notified';
  assert exists (select 1 from public.automation_log
                 where rule = 'ticket_notify_failed' and details ->> 'code' = v_bad ->> 'code'),
    'the failure is logged';
  perform public.ticket_notify_changes();
  assert (select count(*) from public.automation_log
          where rule = 'ticket_notify_failed' and details ->> 'code' = v_bad ->> 'code') = 1,
    'logged once a day, not every run';
  drop trigger test_subs_fail on public.ticket_subscriptions;
  drop function public.test_subs_fail();

  ----------------------------------------------------------------- limit
  for i in 1..21 loop
    insert into public.voice_appeals (direction_id, topic_id, body, source, is_demo)
    values (v_voice_dir, v_topic, 'ТЕСТ-ЛИМИТ', 'web', false)
    returning id into v_appeal;
    v_t := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
    v_r := public.ticket_subscribe(v_t ->> 'code', left(v_t ->> 'secret', 8), c_c);
    if i <= 20 then
      assert v_r ->> 'subscribed' = 'true', 'subscription ' || i || ' accepted';
    else
      assert v_r = '{"subscribed": false, "reason": "limit"}'::jsonb, '21st refused: ' || coalesce(v_r::text, 'null');
    end if;
  end loop;
  assert (select count(*) from public.ticket_subscriptions where chat_id = c_c) = 20, 'at most 20 per chat';
  -- Re-subscribing to one already held is still fine at the limit.
  v_r := public.ticket_subscribe(
    (select code from public.ticket_subscriptions where chat_id = c_c limit 1),
    (select left(p.secret::text, 8) from public.public_tickets p
       join public.ticket_subscriptions s on s.code = p.code where s.chat_id = c_c limit 1),
    c_c);
  assert v_r ->> 'subscribed' = 'true', 're-subscribing at the limit works';

  ---------------------------------------------------------------- access
  assert (select relrowsecurity from pg_class where oid = 'public.ticket_subscriptions'::regclass),
    'RLS on ticket_subscriptions';
  assert not has_table_privilege('anon', 'public.ticket_subscriptions', 'select'), 'anon cannot read subscriptions';
  assert not has_function_privilege('anon', 'public.ticket_subscribe(text, text, bigint)', 'execute'), 'anon: no subscribe';
  assert not has_function_privilege('authenticated', 'public.ticket_subscribe(text, text, bigint)', 'execute'),
    'authenticated: no subscribe';
  assert not has_function_privilege('anon', 'public.ticket_confirm_by_chat(text, bigint, boolean)', 'execute'),
    'anon: no confirm_by_chat';
  assert not has_function_privilege('anon', 'public.ticket_notify_changes()', 'execute'), 'anon: no notify';
  assert has_function_privilege('service_role', 'public.ticket_subscribe(text, text, bigint)', 'execute'),
    'service_role: subscribe';
  assert has_function_privilege('service_role', 'public.ticket_confirm_by_chat(text, bigint, boolean)', 'execute'),
    'service_role: confirm_by_chat';
  assert exists (select 1 from cron.job where jobname = 'ticket-notify' and command = 'select public.ticket_notify_changes()'),
    'notifier is scheduled';

  raise exception 'SUBS_TEST_PASSED';
end;
$test$;
