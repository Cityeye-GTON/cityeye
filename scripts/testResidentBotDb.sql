-- Tests for the resident bot database pieces (P8, task 1).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'RESIDENT_BOT_TEST_PASSED',
-- so every row it creates is rolled back. Any other error is a failure.
-- Chat ids 9000000001xx are made up and belong to no real chat.

do $test$
declare
  c_a constant bigint := 900000000101;
  c_b constant bigint := 900000000102;
  v_voice_dir uuid;
  v_topic uuid;
  v_service uuid;
  v_appeal uuid;
  v_problem uuid;
  v_appeal2 uuid;
  v_appeal3 uuid;
  v_problem2 uuid;
  v_t2 jsonb;
  v_t jsonb;
  v_r jsonb;
  v_state text;
  v_names text[];
begin
  select id into v_voice_dir from public.directions where slug = 'voice-abai';
  select t.id, t.service_id into v_topic, v_service
  from public.voice_topics t
  where t.direction_id = v_voice_dir and t.service_id is not null
  limit 1;
  assert v_topic is not null, 'voice-abai has a topic with a service';

  ------------------------------------------------------------- consents
  assert (select relrowsecurity from pg_class where oid = 'public.telegram_consents'::regclass),
    'RLS on telegram_consents';
  assert not has_table_privilege('anon', 'public.telegram_consents', 'select'), 'anon cannot read consents';
  assert not has_table_privilege('authenticated', 'public.telegram_consents', 'insert'), 'authenticated cannot write consents';
  assert has_table_privilege('service_role', 'public.telegram_consents', 'insert'), 'service_role writes consents';
  insert into public.telegram_consents (chat_id, version) values (c_a, '2026-11-27');
  insert into public.telegram_consents (chat_id, version) values (c_a, '2026-11-27') on conflict do nothing;
  assert (select count(*) from public.telegram_consents where chat_id = c_a) = 1, 'repeat consent: one row';
  assert (select accepted_at is not null from public.telegram_consents where chat_id = c_a), 'accepted_at is set';

  ------------------------------------------------------- photo_required
  select array_agg(name order by name) into v_names
  from public.voice_topics where direction_id = v_voice_dir and photo_required;
  assert v_names = array['Дороги и тротуары', 'Мусор и благоустройство', 'Уличное освещение'],
    'photo_required exactly for the three topics of voice-abai: ' || coalesce(v_names::text, 'null');
  assert not exists (
    select 1 from public.voice_topics
    where photo_required and name not in ('Дороги и тротуары', 'Уличное освещение', 'Мусор и благоустройство')
  ), 'no other topic requires a photo';

  ------------------------------------------------------ session columns
  assert exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'telegram_sessions' and column_name = 'voice_photo_url'),
    'telegram_sessions.voice_photo_url';
  assert exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'telegram_sessions' and column_name = 'resident_territory'),
    'telegram_sessions.resident_territory';

  ------------------------------------------------------------ rating
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.41, 80.22, 'ТЕСТ-ОЦЕНКА', 'web', false, now() - interval '2 days')
  returning id into v_appeal;
  v_t := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal);
  v_r := public.ticket_subscribe(v_t ->> 'code', left(v_t ->> 'secret', 8), c_a);
  assert v_r ->> 'subscribed' = 'true', 'subscribed: ' || coalesce(v_r::text, 'null');

  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_voice_dir, v_topic, v_service, 50.41, 80.22, 1, false, now() + interval '10 days', now() - interval '1 day')
  returning id into v_problem;
  update public.voice_appeals set problem_id = v_problem where id = v_appeal;
  update public.voice_problems
  set status = 'resolved', resolved_at = now() - interval '1 hour', resolution_note = 'Сделано'
  where id = v_problem;

  -- No «Да» yet.
  begin
    perform public.ticket_rate_by_chat(v_t ->> 'code', c_a, 4::smallint);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0001', 'score before «Да»: P0001, got ' || coalesce(v_state, 'no error');

  v_r := public.ticket_confirm(v_t ->> 'code', (v_t ->> 'secret')::uuid, true);
  assert (select confirm_answer from public.public_tickets where code = v_t ->> 'code') is true, '«Да» stored';

  v_r := public.ticket_rate_by_chat(v_t ->> 'code', c_a, 4::smallint);
  assert v_r = jsonb_build_object('code', v_t ->> 'code', 'score', 4), 'score 4: ' || v_r::text;
  assert (select resident_score from public.public_tickets where code = v_t ->> 'code') = 4, 'score 4 stored';

  v_r := public.ticket_rate_by_chat(lower(v_t ->> 'code'), c_a, 5::smallint);
  assert v_r ->> 'score' = '5', 'repeat overwrites: ' || v_r::text;
  assert (select resident_score from public.public_tickets where code = v_t ->> 'code') = 5, 'score 5 stored';

  begin
    perform public.ticket_rate_by_chat(v_t ->> 'code', c_a, 0::smallint);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = '22023', 'score 0: 22023, got ' || coalesce(v_state, 'no error');
  begin
    perform public.ticket_rate_by_chat(v_t ->> 'code', c_a, 6::smallint);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = '22023', 'score 6: 22023, got ' || coalesce(v_state, 'no error');
  assert (select resident_score from public.public_tickets where code = v_t ->> 'code') = 5, 'bad scores change nothing';

  -- A chat that does not follow the ticket, and an unknown code.
  begin
    perform public.ticket_rate_by_chat(v_t ->> 'code', c_b, 3::smallint);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0002', 'foreign chat: P0002, got ' || coalesce(v_state, 'no error');
  begin
    perform public.ticket_rate_by_chat('AB-99999999', c_a, 3::smallint);
    v_state := null;
  exception when others then
    v_state := sqlstate;
  end;
  assert v_state = 'P0002', 'unknown code: P0002, got ' || coalesce(v_state, 'no error');

  ------------------------------- one «Решено?» per chat (task 4, migration
  -- 20261128120000): a chat that follows the ticket of its appeal hears from
  -- the ticket notifier only, not also from voice_ask_rating ('rate:…').
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.42, 80.23, 'ТЕСТ-ОДИН-ВОПРОС-1', 'telegram', false, now() - interval '2 days')
  returning id into v_appeal2;
  insert into public.voice_appeals (direction_id, topic_id, lat, lng, body, source, is_demo, created_at)
  values (v_voice_dir, v_topic, 50.42, 80.23, 'ТЕСТ-ОДИН-ВОПРОС-2', 'telegram', false, now() - interval '2 days')
  returning id into v_appeal3;
  insert into public.voice_appeal_owners (appeal_id, chat_id) values (v_appeal2, c_a), (v_appeal3, c_b);
  v_t2 := public.ticket_issue('voice-abai', 'voice_appeal', v_appeal2);
  v_r := public.ticket_subscribe(v_t2 ->> 'code', left(v_t2 ->> 'secret', 8), c_a);
  assert v_r ->> 'subscribed' = 'true', 'second ticket subscribed: ' || coalesce(v_r::text, 'null');

  insert into public.voice_problems (direction_id, topic_id, service_id, center_lat, center_lng, appeal_count, is_demo, due_at, created_at)
  values (v_voice_dir, v_topic, v_service, 50.42, 80.23, 2, false, now() + interval '10 days', now() - interval '1 day')
  returning id into v_problem2;
  update public.voice_appeals set problem_id = v_problem2 where id in (v_appeal2, v_appeal3);
  update public.voice_problems
  set status = 'resolved', resolved_at = now(), resolution_note = 'Сделано'
  where id = v_problem2;

  assert not exists (
    select 1 from public.telegram_outbox
    where chat_id = c_a and reply_markup::text like '%rate:' || v_problem2 || '%'
  ), 'a chat following the ticket gets no rate: question';
  assert (
    select count(*) from public.telegram_outbox
    where chat_id = c_b and reply_markup::text like '%rate:' || v_problem2 || ':y%'
  ) = 1, 'a chat without a ticket still gets one rate: question';
  -- The ticket asks instead: its stage is resolved and «Решено?» is open.
  v_r := public.ticket_details((select t from public.public_tickets t where code = v_t2 ->> 'code'));
  assert v_r ->> 'stage' = 'resolved' and (v_r ->> 'can_confirm')::boolean,
    'the ticket asks «Решено?»: ' || coalesce(v_r::text, 'null');

  ------------------------------------------------- session steps (task 3)
  insert into public.telegram_sessions (chat_id, voice_step) values (c_a, 'consent');
  update public.telegram_sessions set voice_step = 'photo' where chat_id = c_a;
  v_state := null;
  begin
    update public.telegram_sessions set voice_step = 'nonsense' where chat_id = c_a;
  exception when check_violation then
    v_state := sqlstate;
  end;
  assert v_state = '23514', 'an unknown step is refused';

  ------------------------------------- own words (AI intake, task 3)
  update public.telegram_sessions set voice_step = 'topic' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 501) = 'step', 'not at a free-text step: step';
  update public.telegram_sessions set voice_step = 'freetext' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 501) = 'claimed', 'a new message is claimed';
  assert (select voice_step from public.telegram_sessions where chat_id = c_a) = 'freetext_wait',
    'the session waits for the reading';
  assert public.telegram_claim_freetext(c_a, 501) = 'same', 'the same message again: same';
  assert public.telegram_claim_freetext(c_a, 502) = 'busy', 'another message while reading: busy';
  update public.telegram_sessions set updated_at = now() - interval '5 minutes' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 502) = 'claimed', 'a lost reading can be taken again';
  update public.telegram_sessions
  set voice_step = 'freetext_card', voice_topic_confidence = 'high' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 502) = 'same', 'a repeat after the card: same';
  assert public.telegram_claim_freetext(c_a, 503) = 'claimed', 'new words at the card are read';
  assert public.telegram_claim_freetext(c_b, 1) = 'step', 'a chat without a session: step';
  -- A reading killed with its request: the same message re-sent is read again
  -- once 45 s have passed, not before.
  update public.telegram_sessions set updated_at = now() - interval '20 seconds' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 503) = 'same', 'the same message within 45 s: same';
  update public.telegram_sessions set updated_at = now() - interval '50 seconds' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 503) = 'claimed', 'the same message after 45 s: read again';
  update public.telegram_sessions set voice_step = 'place' where chat_id = c_a;
  assert public.telegram_claim_freetext(c_a, 503) = 'same', 'the same message at a later step: same';
  v_state := null;
  begin
    update public.telegram_sessions set voice_summary = repeat('я', 301) where chat_id = c_a;
  exception when check_violation then
    v_state := sqlstate;
  end;
  assert v_state = '23514', 'a summary over 300 characters is refused';
  v_state := null;
  begin
    update public.telegram_sessions set voice_topic_confidence = 'maybe' where chat_id = c_a;
  exception when check_violation then
    v_state := sqlstate;
  end;
  assert v_state = '23514', 'an unknown confidence is refused';
  assert not has_function_privilege('anon', 'public.telegram_claim_freetext(bigint, bigint, integer)', 'execute'),
    'anon: no telegram_claim_freetext';
  assert not has_function_privilege('authenticated', 'public.telegram_claim_freetext(bigint, bigint, integer)', 'execute'),
    'authenticated: no telegram_claim_freetext';
  assert has_function_privilege('service_role', 'public.telegram_claim_freetext(bigint, bigint, integer)', 'execute'),
    'service_role: telegram_claim_freetext';

  ---------------------------------------------------------------- access
  assert not has_function_privilege('anon', 'public.ticket_rate_by_chat(text, bigint, smallint)', 'execute'),
    'anon: no ticket_rate_by_chat';
  assert not has_function_privilege('authenticated', 'public.ticket_rate_by_chat(text, bigint, smallint)', 'execute'),
    'authenticated: no ticket_rate_by_chat';
  assert has_function_privilege('service_role', 'public.ticket_rate_by_chat(text, bigint, smallint)', 'execute'),
    'service_role: ticket_rate_by_chat';

  raise exception 'RESIDENT_BOT_TEST_PASSED';
end;
$test$;
