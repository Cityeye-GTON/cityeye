-- "Голос района" closes the loop: when a systemic problem is resolved, everyone
-- whose appeal is part of it hears what was done, in their language.
--
-- This links a Telegram chat to an appeal, so the table is for the server only and
-- rows go away once the person has been told, or after 180 days.

create table if not exists public.voice_appeal_watchers (
  appeal_id uuid not null references public.voice_appeals (id) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now(),
  primary key (appeal_id, chat_id)
);

create index if not exists voice_appeal_watchers_created_idx
  on public.voice_appeal_watchers (created_at);

alter table public.voice_appeal_watchers enable row level security;
revoke all on public.voice_appeal_watchers from anon, authenticated;
grant all on public.voice_appeal_watchers to service_role;

create or replace function public.voice_resolve_problem(
  p_problem_id uuid,
  p_note text,
  p_actor_role text,
  p_via_demo boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_problem public.voice_problems%rowtype;
  v_topic public.voice_topics%rowtype;
  v_demo_enabled boolean;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_notified integer;
begin
  select * into v_problem from public.voice_problems where id = p_problem_id for update;
  if not found then
    raise exception 'Проблема не найдена' using errcode = 'P0002';
  end if;
  if p_actor_role not in ('service', 'akimat') then
    raise exception 'Закрыть проблему может служба или акимат' using errcode = '42501';
  end if;
  if p_via_demo then
    select coalesce((settings ->> 'demo_enabled')::boolean, false) into v_demo_enabled
    from public.directions where id = v_problem.direction_id;
    if not (v_problem.is_demo and v_demo_enabled) then
      raise exception 'Демо-роль работает только с демо-данными' using errcode = '42501';
    end if;
  end if;
  if v_problem.status <> 'open' then
    raise exception 'Проблема уже закрыта' using errcode = 'P0001';
  end if;
  if v_note = '' then
    raise exception 'Опишите, что сделано' using errcode = 'P0001';
  end if;

  update public.voice_problems
  set status = 'resolved', resolved_at = now(), resolution_note = v_note
  where id = p_problem_id;

  select * into v_topic from public.voice_topics where id = v_problem.topic_id;

  insert into public.automation_log (direction_id, is_automatic, rule, summary, entity_type, entity_id, details)
  values (
    v_problem.direction_id, false, 'problem_resolved',
    format('Системная проблема «%s» закрыта', v_topic.name),
    'voice_problem', p_problem_id, jsonb_build_object('role', p_actor_role)
  );

  -- Someone with several appeals in this problem hears about it once.
  with told as (
    delete from public.voice_appeal_watchers w
    using public.voice_appeals a
    where a.id = w.appeal_id and a.problem_id = p_problem_id
    returning w.chat_id
  )
  insert into public.telegram_outbox (chat_id, body)
  select
    c.chat_id,
    case
      when s.lang = 'kk' then format(
        'Сіз хабарлаған «%s» мәселесі шешілді. Не істелді: %s',
        coalesce(v_topic.name_kk, v_topic.name), v_note
      )
      else format('Проблему «%s», о которой вы сообщали, решили. Что сделано: %s', v_topic.name, v_note)
    end
  from (select distinct chat_id from told) c
  left join public.telegram_sessions s on s.chat_id = c.chat_id;

  get diagnostics v_notified = row_count;

  if v_notified > 0 then
    insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
    values (
      v_problem.direction_id, 'problem_resolved_notifies',
      format('Проблема «%s» решена: жителям отправлено сообщение', v_topic.name),
      'voice_problem', p_problem_id, jsonb_build_object('recipients', v_notified)
    );
  end if;

  return jsonb_build_object('status', 'resolved', 'notified', v_notified);
end;
$$;

select cron.schedule(
  'voice-watchers-cleanup',
  '20 3 * * *',
  $$delete from public.voice_appeal_watchers where created_at < now() - interval '180 days'$$
);
