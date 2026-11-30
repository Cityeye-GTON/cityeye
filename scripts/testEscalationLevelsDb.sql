-- Tests: overdue message levels, recipients per level and their settings (P7, task 1).
--
-- Run the whole file as one statement through the Supabase SQL tool. It is a
-- single DO block that ends by raising the sentinel 'ESCALATION_LEVELS_TEST_PASSED',
-- so every row it creates (and every message it queues) is rolled back. Any
-- other error is a failure; 'ESCALATION_LEVELS_TEST_FAILED' lists every check that
-- did not hold. Chat ids 9000000007xx are made up and belong to no real chat.
--
-- Rows queued inside this transaction all have created_at = now() (the
-- transaction start), which is how the checks tell them from other rows.

do $test$
declare
  c_both   constant bigint := 900000000701; -- on levels 1 and 2 of waste-konaev
  c_second constant bigint := 900000000702; -- only on level 2 of waste-konaev (by invite)

  v_waste uuid;
  v_new_dir uuid;
  v_level public.escalation_levels%rowtype;
  v_enabled_at timestamptz;
  v_migrated timestamptz;
  v_token text;
  v_r jsonb;
  v_n integer;
  v_state text;
  v_fail text[] := '{}';
begin
  ---------------------------------------------------------------- setup
  select id into v_waste from public.directions where slug = 'waste-konaev';
  assert v_waste is not null, 'waste-konaev exists';

  ------------------------------------------------- initial level 1 everywhere
  select count(*) into v_n from public.directions d
  where not exists (
    select 1 from public.escalation_levels l
    where l.direction_id = d.id and l.level = 1 and l.name = 'Ответственный'
      and l.delay_hours = 0 and l.enabled and l.enabled_at is not null
  );
  if v_n <> 0 then v_fail := v_fail || format('%s directions without level 1 «Ответственный»', v_n); end if;

  -- Overdue messages sent before the migration are level 1 of cycle 1. The seeded
  -- level 1 rows carry the migration time in updated_at.
  select min(updated_at) into v_migrated from public.escalation_levels where level = 1;
  select count(*) into v_n from public.waste_tasks t
  where t.escalated_at <= v_migrated and not exists (
    select 1 from public.escalation_steps e
    where e.entity_type = 'waste_task' and e.entity_id = t.id and e.cycle = 1 and e.level = 1
  );
  if v_n <> 0 then v_fail := v_fail || format('%s escalated tasks without a level 1 step', v_n); end if;
  select count(*) into v_n from public.voice_problems p
  where p.escalated_at <= v_migrated and not exists (
    select 1 from public.escalation_steps e
    where e.entity_type = 'voice_problem' and e.entity_id = p.id and e.cycle = 1 and e.level = 1
  );
  if v_n <> 0 then v_fail := v_fail || format('%s escalated problems without a level 1 step', v_n); end if;
  select count(*) into v_n from public.waste_tasks where escalation_cycle is null or escalation_cycle < 1;
  select v_n + count(*) into v_n from public.voice_problems where escalation_cycle is null or escalation_cycle < 1;
  if v_n <> 0 then v_fail := v_fail || format('%s rows without a valid escalation_cycle', v_n); end if;

  -- A chat connected the old way (no level) is a level 1 recipient.
  delete from public.telegram_escalation_chats where direction_id = v_waste;
  insert into public.telegram_escalation_chats (direction_id, chat_id) values (v_waste, c_both);
  if not exists (
    select 1 from public.telegram_escalation_chats
    where direction_id = v_waste and chat_id = c_both and level = 1
  ) then
    v_fail := v_fail || 'a chat without a level is not on level 1';
  end if;

  -- A new direction gets level 1 at once.
  insert into public.directions (slug, name, region, module, map_lat, map_lng, is_active)
  values ('p7-test-direction', 'Тест П7', 'Тест', 'waste_sites', 43.86, 77.06, false)
  returning id into v_new_dir;
  select * into v_level from public.escalation_levels where direction_id = v_new_dir and level = 1;
  if v_level.direction_id is null or v_level.name <> 'Ответственный' or v_level.delay_hours <> 0
     or not v_level.enabled or v_level.enabled_at is null then
    v_fail := v_fail || 'a new direction has no enabled level 1';
  end if;

  ------------------------------------------------------- settings checks
  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 3, "name": "Заместитель акима", "delay_hours": 48, "enabled": true}]', 'akimat', false);
    v_fail := v_fail || 'level 3 was enabled while level 2 is off';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('level 3 without 2: sqlstate ' || v_state); end if;
  end;

  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 2, "name": "Начальник отдела", "delay_hours": 721, "enabled": true}]', 'akimat', false);
    v_fail := v_fail || 'delay_hours 721 was accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('delay 721: sqlstate ' || v_state); end if;
  end;

  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 2, "name": "   ", "delay_hours": 24, "enabled": true}]', 'akimat', false);
    v_fail := v_fail || 'an empty name was accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('empty name: sqlstate ' || v_state); end if;
  end;

  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 2, "name": "Начальник отдела", "delay_hours": 24, "enabled": true}]', 'carrier', false);
    v_fail := v_fail || 'a carrier changed the levels';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> '42501' then v_fail := v_fail || ('carrier: sqlstate ' || v_state); end if;
  end;

  begin
    perform public.escalation_update_levels('waste-konaev',
      '[{"level": 1, "name": "Ответственный", "delay_hours": 0, "enabled": false}]', 'akimat', false);
    v_fail := v_fail || 'level 1 was switched off';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('level 1 off: sqlstate ' || v_state); end if;
  end;

  -- Switching level 2 on sets enabled_at; saving it again unchanged keeps it.
  v_r := public.escalation_update_levels('waste-konaev',
    '[{"level": 2, "name": "Начальник отдела", "delay_hours": 24, "enabled": true}]', 'inspector', false);
  select * into v_level from public.escalation_levels where direction_id = v_waste and level = 2;
  if v_level.direction_id is null or not v_level.enabled or v_level.enabled_at is null
     or v_level.name <> 'Начальник отдела' or v_level.delay_hours <> 24 then
    v_fail := v_fail || 'level 2 was not saved as enabled with enabled_at';
  end if;
  select count(*) into v_n from public.automation_log
  where direction_id = v_waste and created_at = now() and rule = 'settings_changed';
  if v_n <> 1 then v_fail := v_fail || format('enabling level 2: expected 1 log row, got %s', v_n); end if;
  if jsonb_typeof(v_r) <> 'array' then v_fail := v_fail || 'escalation_update_levels did not return the levels'; end if;

  -- now() is fixed inside the test, so move enabled_at back to see that it stays.
  update public.escalation_levels set enabled_at = now() - interval '1 day'
  where direction_id = v_waste and level = 2
  returning enabled_at into v_enabled_at;
  perform public.escalation_update_levels('waste-konaev',
    '[{"level": 1, "name": "Ответственный", "delay_hours": 0, "enabled": true},
      {"level": 2, "name": "Начальник отдела", "delay_hours": 24, "enabled": true}]', 'akimat', false);
  if (select enabled_at from public.escalation_levels where direction_id = v_waste and level = 2)
     is distinct from v_enabled_at then
    v_fail := v_fail || 'saving unchanged levels moved enabled_at';
  end if;
  select count(*) into v_n from public.automation_log
  where direction_id = v_waste and created_at = now() and rule = 'settings_changed';
  if v_n <> 1 then v_fail := v_fail || format('unchanged save wrote to the log (%s rows)', v_n); end if;

  ---------------------------------------------------------- invites
  begin
    perform public.telegram_create_invite('waste-konaev', 'escalation', 'akimat', false);
    v_fail := v_fail || 'an escalation invite without a level was created';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> 'P0001' then v_fail := v_fail || ('invite without level: sqlstate ' || v_state); end if;
  end;

  v_token := public.telegram_create_invite('waste-konaev', 'escalation', 'akimat', false, 2::smallint);
  v_r := public.telegram_accept_invite(v_token, c_second);
  if not coalesce((v_r ->> 'accepted')::boolean, false) then v_fail := v_fail || 'level 2 invite was not accepted'; end if;
  if not exists (
    select 1 from public.telegram_escalation_chats
    where direction_id = v_waste and level = 2 and chat_id = c_second
  ) then
    v_fail := v_fail || 'accepted level 2 invite did not add (direction, 2, chat)';
  end if;
  if exists (
    select 1 from public.telegram_escalation_chats
    where direction_id = v_waste and level = 1 and chat_id = c_second
  ) then
    v_fail := v_fail || 'level 2 invite also added the chat to level 1';
  end if;

  -------------------------------------------------- remove from one level
  insert into public.telegram_escalation_chats (direction_id, level, chat_id) values (v_waste, 2, c_both);
  perform public.escalation_remove_recipient('waste-konaev', 2::smallint, md5(c_both::text), 'akimat', false);
  if exists (select 1 from public.telegram_escalation_chats where direction_id = v_waste and level = 2 and chat_id = c_both) then
    v_fail := v_fail || 'remove_recipient left the chat on level 2';
  end if;
  if not exists (select 1 from public.telegram_escalation_chats where direction_id = v_waste and level = 1 and chat_id = c_both) then
    v_fail := v_fail || 'remove_recipient from level 2 also removed level 1';
  end if;
  begin
    perform public.escalation_remove_recipient('waste-konaev', 1::smallint, md5(c_both::text), 'carrier', false);
    v_fail := v_fail || 'a carrier removed a recipient';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> '42501' then v_fail := v_fail || ('carrier remove: sqlstate ' || v_state); end if;
  end;

  ------------------------------------------------------------ read levels
  v_r := public.escalation_get_levels('waste-konaev');
  if v_r::text like '%' || c_both::text || '%' or v_r::text like '%' || c_second::text || '%' then
    v_fail := v_fail || 'escalation_get_levels returns a chat id';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_r) l, jsonb_array_elements(l -> 'recipients') r
    where (l ->> 'level')::int = 2 and r ->> 'recipient' = md5(c_second::text) and r ->> 'label' = 'Получатель 1'
  ) then
    v_fail := v_fail || ('escalation_get_levels misses the level 2 recipient: ' || v_r::text);
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_r) l
    where (l ->> 'level')::int = 2 and l ->> 'name' = 'Начальник отдела'
      and (l ->> 'delay_hours')::int = 24 and (l ->> 'enabled')::boolean
  ) then
    v_fail := v_fail || 'escalation_get_levels does not show level 2 settings';
  end if;

  ------------------------------------------ digest goes to level 1 only
  -- The pilot holds only demo sites; one real site makes the digest go out.
  insert into public.waste_sites (direction_id, code, address, lat, lng, is_demo)
  values (v_waste, 'P7-TEST-REAL', 'Тестовая улица, 7', 43.86, 77.06, false);
  perform public.direction_send_digests();
  select count(*) into v_n from public.telegram_outbox
  where created_at = now() and chat_id = c_both and body like 'Сводка на утро: %';
  if v_n <> 1 then v_fail := v_fail || format('digest to level 1 chat: expected 1, got %s', v_n); end if;
  select count(*) into v_n from public.telegram_outbox where created_at = now() and chat_id = c_second;
  if v_n <> 0 then v_fail := v_fail || format('level 2 only chat got %s messages from the digest', v_n); end if;

  ------------------------------------------------------------ privileges
  select count(*) into v_n
  from unnest(array[
    'public.escalation_get_levels(text)',
    'public.escalation_update_levels(text, jsonb, text, boolean)',
    'public.escalation_remove_recipient(text, smallint, text, text, boolean)',
    'public.telegram_create_invite(text, text, text, boolean, smallint)'
  ]) f, unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, f, 'execute');
  if v_n <> 0 then v_fail := v_fail || format('anon/authenticated can execute %s new functions', v_n); end if;
  select count(*) into v_n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'telegram_create_invite';
  if v_n <> 1 then v_fail := v_fail || format('telegram_create_invite has %s overloads', v_n); end if;

  if cardinality(v_fail) > 0 then
    raise exception 'ESCALATION_LEVELS_TEST_FAILED: %', array_to_string(v_fail, ' ;; ');
  end if;
  raise exception 'ESCALATION_LEVELS_TEST_PASSED';
end;
$test$;
