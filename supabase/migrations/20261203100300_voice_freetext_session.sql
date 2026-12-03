-- AI intake, task 3: a resident can describe the problem in their own words.
--
--   voice_step              — new steps: 'freetext' (waiting for text or voice),
--                             'freetext_wait' (the words are being read),
--                             'freetext_card' (the «Я понял так» card is shown).
--   voice_topic_confidence  — 'high'/'low' when the topic came from the model;
--                             null when the resident chose it with a button.
--   voice_message_id        — the Telegram message the draft was read from, so a
--                             re-delivered update makes no second card or appeal.
--   telegram_claim_freetext — takes one message for reading, atomically.

alter table public.telegram_sessions
  add column if not exists voice_topic_confidence text
    constraint telegram_sessions_voice_topic_confidence_check
    check (voice_topic_confidence in ('high', 'low')),
  add column if not exists voice_message_id bigint;

alter table public.telegram_sessions drop constraint if exists telegram_sessions_voice_step_check;
alter table public.telegram_sessions
  add constraint telegram_sessions_voice_step_check
  check (voice_step = any (array[
    'consent', 'topic', 'photo', 'place', 'details', 'confirm',
    'freetext', 'freetext_wait', 'freetext_card'
  ]));

-- 'claimed': this request reads the message (the session is now 'freetext_wait').
-- 'same':    this message was already taken (Telegram sent the update again).
-- 'busy':    another message of this chat is being read right now.
-- 'step':    the chat is not at a free-text step.
-- A 'freetext_wait' older than p_stale_seconds was lost (the request died) and
-- can be taken again.
create or replace function public.telegram_claim_freetext(
  p_chat_id bigint,
  p_message_id bigint,
  p_stale_seconds integer default 120
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_step text;
  v_message bigint;
  v_at timestamptz;
begin
  select voice_step, voice_message_id, updated_at
  into v_step, v_message, v_at
  from public.telegram_sessions
  where chat_id = p_chat_id
  for update;
  if not found then
    return 'step';
  end if;
  if v_message is not distinct from p_message_id then
    return 'same';
  end if;
  if v_step in ('freetext', 'freetext_card')
     or (v_step = 'freetext_wait'
         and v_at < now() - make_interval(secs => greatest(p_stale_seconds, 30))) then
    update public.telegram_sessions
    set voice_step = 'freetext_wait', voice_message_id = p_message_id, updated_at = now()
    where chat_id = p_chat_id;
    return 'claimed';
  end if;
  if v_step = 'freetext_wait' then
    return 'busy';
  end if;
  return 'step';
end;
$$;

revoke all on function public.telegram_claim_freetext(bigint, bigint, integer) from public, anon, authenticated;
grant execute on function public.telegram_claim_freetext(bigint, bigint, integer) to service_role;
