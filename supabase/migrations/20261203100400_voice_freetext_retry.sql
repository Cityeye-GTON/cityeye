-- AI intake, task 3 fixes: a reading lost with its request is read again, and
-- the card can be shown again in the other language.
--
--   voice_summary           — the one-line summary of the card, for repeating it.
--   telegram_claim_freetext — a reading counts as lost after 45 s (the bot keeps
--                             speech to text and the model under 40 s), and the
--                             same message re-sent after that is read again
--                             instead of staying silent.

alter table public.telegram_sessions
  add column if not exists voice_summary text
    constraint telegram_sessions_voice_summary_length check (char_length(voice_summary) <= 300);

create or replace function public.telegram_claim_freetext(
  p_chat_id bigint,
  p_message_id bigint,
  p_stale_seconds integer default 45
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
  v_lost boolean;
begin
  select voice_step, voice_message_id, updated_at
  into v_step, v_message, v_at
  from public.telegram_sessions
  where chat_id = p_chat_id
  for update;
  if not found then
    return 'step';
  end if;
  v_lost := v_step = 'freetext_wait'
    and v_at < now() - make_interval(secs => greatest(p_stale_seconds, 30));
  if v_message is not distinct from p_message_id and not v_lost then
    return 'same';
  end if;
  if v_step in ('freetext', 'freetext_card') or v_lost then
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
