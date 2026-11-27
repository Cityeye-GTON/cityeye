-- P8, task 4: a resident whose bot appeal got a public number follows it as a
-- ticket (ticket_subscriptions), and the ticket notifier (ticket_notify_changes)
-- already asks «Решено?» when the problem is resolved. The old rating question
-- (voice_ask_rating, 'rate:<problem>:y|n') must not ask that chat a second time.
-- A chat that follows a ticket of any appeal in the closed problem is skipped;
-- everyone else is asked as before (20261110100000_resident_feedback.sql).
-- create or replace keeps the trigger and the grants.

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
    where a.problem_id = new.id
      and not exists (
        select 1
        from public.ticket_subscriptions ts
        join public.public_tickets t on t.code = ts.code and t.kind = 'voice_appeal'
        join public.voice_appeals ta on ta.id = t.ref_id
        where ts.chat_id = o.chat_id and ta.problem_id = new.id
      );
  end if;
  return null;
end;
$$;

revoke all on function public.voice_ask_rating() from public, anon, authenticated;
