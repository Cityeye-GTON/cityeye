-- The bot shows a resident their appeal before sending it, so the draft
-- description waits in the session until they press "Send".

alter table public.telegram_sessions add column if not exists voice_body text;

alter table public.telegram_sessions drop constraint if exists telegram_sessions_voice_step_check;
alter table public.telegram_sessions
  add constraint telegram_sessions_voice_step_check
  check (voice_step = any (array['topic', 'place', 'details', 'confirm']));

alter table public.telegram_sessions drop constraint if exists telegram_sessions_voice_body_length;
alter table public.telegram_sessions
  add constraint telegram_sessions_voice_body_length check (char_length(voice_body) <= 4000);
