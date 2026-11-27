-- P8, task 1: database pieces of the resident Telegram bot.
--
--   telegram_consents     — one row per chat and consent version; written by the bot only.
--   voice_topics.photo_required — a photo is mandatory for three topics.
--   telegram_sessions     — draft photo and the chosen territory.
--   public_tickets.resident_score — 1..5, only after the resident answered «Да».
--   ticket_rate_by_chat   — the rating buttons: the chat must follow the ticket.

create table if not exists public.telegram_consents (
  chat_id bigint not null,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (chat_id, version)
);

alter table public.telegram_consents enable row level security;
revoke all on public.telegram_consents from anon, authenticated;
grant all on public.telegram_consents to service_role;

alter table public.voice_topics
  add column if not exists photo_required boolean not null default false;

update public.voice_topics
set photo_required = true
where name in ('Дороги и тротуары', 'Уличное освещение', 'Мусор и благоустройство');

alter table public.telegram_sessions
  add column if not exists voice_photo_url text,
  add column if not exists resident_territory text
    check (resident_territory in ('abai', 'konaev'));

alter table public.public_tickets
  add column if not exists resident_score smallint
    check (resident_score between 1 and 5);

-- {code, score}. P0002: no such ticket, or this chat does not follow it.
-- P0001: the resident has not answered «Да». 22023: score outside 1..5.
-- A repeat overwrites the score.
create or replace function public.ticket_rate_by_chat(p_code text, p_chat_id bigint, p_score smallint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
begin
  if p_score is null or p_score < 1 or p_score > 5 then
    raise exception 'Оценка от 1 до 5' using errcode = '22023';
  end if;

  select t.* into v_ticket
  from public.public_tickets t
  join public.ticket_subscriptions s on s.code = t.code and s.chat_id = p_chat_id
  where t.code = public.ticket_normalize_code(p_code);
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;

  if v_ticket.confirm_answer is not true then
    raise exception 'Оценка возможна после ответа «Да»' using errcode = 'P0001';
  end if;

  update public.public_tickets set resident_score = p_score where code = v_ticket.code;

  return jsonb_build_object('code', v_ticket.code, 'score', p_score);
end;
$$;

revoke all on function public.ticket_rate_by_chat(text, bigint, smallint) from public, anon, authenticated;
grant execute on function public.ticket_rate_by_chat(text, bigint, smallint) to service_role;
