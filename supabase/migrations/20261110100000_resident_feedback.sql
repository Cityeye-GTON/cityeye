-- Residents can follow and judge what happened to what they sent: the bot lists
-- their own appeals, and after a problem is closed asks whether it really is solved.
-- An answer of "not solved" is logged for a person to look at; it reopens nothing.

alter table public.telegram_outbox add column if not exists reply_markup jsonb;

-- Which chat sent which appeal, so a chat only ever sees its own.
create table if not exists public.voice_appeal_owners (
  appeal_id uuid primary key references public.voice_appeals (id) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists voice_appeal_owners_chat_idx on public.voice_appeal_owners (chat_id, created_at desc);

create table if not exists public.voice_problem_ratings (
  problem_id uuid not null references public.voice_problems (id) on delete cascade,
  chat_id bigint not null,
  solved boolean not null,
  created_at timestamptz not null default now(),
  primary key (problem_id, chat_id)
);

alter table public.voice_appeal_owners enable row level security;
alter table public.voice_problem_ratings enable row level security;
revoke all on public.voice_appeal_owners, public.voice_problem_ratings from anon, authenticated;
grant all on public.voice_appeal_owners, public.voice_problem_ratings to service_role;

-- Only someone whose appeal is part of the problem can rate it, once (a new answer replaces the old).
create or replace function public.voice_rate_problem(p_problem_id uuid, p_chat_id bigint, p_solved boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_problem public.voice_problems%rowtype;
  v_topic text;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id;
  if not found or v_problem.status <> 'resolved' or not exists (
    select 1 from public.voice_appeal_owners o
    join public.voice_appeals a on a.id = o.appeal_id
    where o.chat_id = p_chat_id and a.problem_id = p_problem_id
  ) then
    return jsonb_build_object('rated', false);
  end if;

  insert into public.voice_problem_ratings (problem_id, chat_id, solved)
  values (p_problem_id, p_chat_id, p_solved)
  on conflict (problem_id, chat_id) do update set solved = excluded.solved, created_at = now();

  if not p_solved then
    select name into v_topic from public.voice_topics where id = v_problem.topic_id;
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_problem.direction_id, 'resident_says_unsolved',
      format('Житель сообщил, что проблема «%s» не решена', v_topic),
      'voice_problem', p_problem_id, '{}'::jsonb
    );
  end if;

  return jsonb_build_object('rated', true);
end;
$$;

-- When a problem is closed, everyone who wrote about it is asked once.
create or replace function public.voice_ask_rating()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'resolved' and old.status <> 'resolved' then
    insert into public.telegram_outbox (chat_id, body, reply_markup)
    select distinct on (o.chat_id)
      o.chat_id,
      case when s.lang = 'kk' then 'Мәселе шынымен шешілді ме?' else 'Проблема действительно решена?' end,
      jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
        jsonb_build_object('text', case when s.lang = 'kk' then 'Шешілді' else 'Решено' end,
          'callback_data', 'rate:' || new.id || ':y'),
        jsonb_build_object('text', case when s.lang = 'kk' then 'Шешілген жоқ' else 'Не решено' end,
          'callback_data', 'rate:' || new.id || ':n')
      )))
    from public.voice_appeal_owners o
    join public.voice_appeals a on a.id = o.appeal_id
    left join public.telegram_sessions s on s.chat_id = o.chat_id
    where a.problem_id = new.id;
  end if;
  return null;
end;
$$;

drop trigger if exists voice_ask_rating on public.voice_problems;
create trigger voice_ask_rating
after update of status on public.voice_problems
for each row execute function public.voice_ask_rating();

revoke all on function public.voice_rate_problem(uuid, bigint, boolean) from public, anon, authenticated;
revoke all on function public.voice_ask_rating() from public, anon, authenticated;
grant execute on function public.voice_rate_problem(uuid, bigint, boolean) to service_role;
