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
  assert not exists (select 1 from public.telegram_outbox where chat_id in (c_a, c_b, c_c)),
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
    = array['code', 'stage', 'subscribed', 'updated_at'], 'only code, stage, date: ' || v_r::text;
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
