-- P8, task 3: the resident bot asks consent before the topic and a photo
-- after it, so a draft can also wait at the 'consent' and 'photo' steps.

alter table public.telegram_sessions drop constraint if exists telegram_sessions_voice_step_check;
alter table public.telegram_sessions
  add constraint telegram_sessions_voice_step_check
  check (voice_step = any (array['consent', 'topic', 'photo', 'place', 'details', 'confirm']));
