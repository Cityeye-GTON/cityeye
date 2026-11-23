-- P2, task 5: a resident follows a ticket in the Telegram bot.
--
--   ticket_subscribe       — /start t_<code>_<first 8 of secret>: subscribe a chat
--                            (not for demo tickets, at most 20 per chat) and return
--                            the current stage only.
--   ticket_notify_changes  — run by pg_cron every 2 minutes: a stage that differs
--                            from what the chat was last told queues ONE message in
--                            telegram_outbox and records the new stage. Running it
--                            twice sends nothing new. Demo tickets are skipped.
--   ticket_confirm_by_chat — «Решено» / «Не решено» buttons: the chat must be
--                            subscribed; then exactly ticket_confirm with the
--                            stored secret.
-- Stage is computed (ticket_details), not stored, so a schedule is used rather
-- than triggers: a stage moves on changes in five different tables.

create table if not exists public.ticket_subscriptions (
  code text not null references public.public_tickets (code) on delete cascade,
  chat_id bigint not null,
  created_at timestamptz not null default now(),
  -- The stage this chat was last told about.
  last_stage text,
  primary key (code, chat_id)
);

create index if not exists ticket_subscriptions_chat_idx on public.ticket_subscriptions (chat_id);

alter table public.ticket_subscriptions enable row level security;
revoke all on public.ticket_subscriptions from anon, authenticated;
grant all on public.ticket_subscriptions to service_role;

-- The same names as lib/tickets/labels.js (a test compares them).
create or replace function public.ticket_stage_label(p_stage text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_stage
    when 'received' then 'Принято'
    when 'grouped' then 'Объединено в проблему'
    when 'assigned' then 'Передано службе'
    when 'in_progress' then 'В работе'
    when 'resolved' then 'Решено'
    when 'closed' then 'Закрыто без работ'
    when 'reopened' then 'Возвращено в работу'
    else p_stage
  end;
$$;

-- АБ-0001 → AB-0001: Latin letters keep links and button data plain ASCII.
create or replace function public.ticket_latin_code(p_code text)
returns text
language sql
immutable
set search_path = public
as $$
  select replace(replace(p_code, 'АБ', 'AB'), 'КН', 'KN');
$$;

-- Not found (unknown code, wrong or malformed prefix) → null.
-- Demo → {subscribed:false, reason:'demo'}; over 20 → {subscribed:false, reason:'limit'}.
-- Otherwise {subscribed:true, code, stage, updated_at}. Nothing else about the ticket.
create or replace function public.ticket_subscribe(p_code text, p_secret_prefix text, p_chat_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_details jsonb;
  v_count integer;
begin
  if p_chat_id is null or p_secret_prefix is null or p_secret_prefix !~ '^[0-9a-fA-F]{8}$' then
    return null;
  end if;

  select * into v_ticket from public.public_tickets where code = public.ticket_normalize_code(p_code);
  if not found or left(v_ticket.secret::text, 8) <> lower(p_secret_prefix) then
    return null;
  end if;
  if v_ticket.is_demo then
    return jsonb_build_object('subscribed', false, 'reason', 'demo');
  end if;

  v_details := public.ticket_details(v_ticket);
  if v_details is null then
    return null;
  end if;

  -- One chat at a time, so two quick links cannot both pass the limit.
  perform pg_advisory_xact_lock(hashtext('ticket_subscribe:' || p_chat_id::text));
  if not exists (select 1 from public.ticket_subscriptions where code = v_ticket.code and chat_id = p_chat_id) then
    select count(*) into v_count from public.ticket_subscriptions where chat_id = p_chat_id;
    if v_count >= 20 then
      return jsonb_build_object('subscribed', false, 'reason', 'limit');
    end if;
  end if;

  -- The answer tells the chat the current stage, so that is what it knows now.
  insert into public.ticket_subscriptions (code, chat_id, last_stage)
  values (v_ticket.code, p_chat_id, v_details ->> 'stage')
  on conflict (code, chat_id) do update set last_stage = excluded.last_stage;

  return jsonb_build_object(
    'subscribed', true,
    'code', v_ticket.code,
    'stage', v_details ->> 'stage',
    'updated_at', v_details -> 'updated_at'
  );
end;
$$;

-- Queue one message per subscription whose ticket moved to another stage.
-- The update-then-insert is a single statement guarded by «last_stage is distinct
-- from the new stage», so a second (or concurrent) run finds nothing to send.
-- Returns the number of messages queued.
create or replace function public.ticket_notify_changes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_details jsonb;
  v_stage text;
  v_body text;
  v_markup jsonb;
  v_latin text;
  v_rows integer;
  v_total integer := 0;
begin
  -- Old subscriptions end quietly.
  delete from public.ticket_subscriptions where created_at < now() - interval '180 days';

  for v_ticket in
    select t.* from public.public_tickets t
    where not t.is_demo
      and exists (select 1 from public.ticket_subscriptions s where s.code = t.code)
    order by t.code
  loop
    v_details := public.ticket_details(v_ticket);
    v_stage := v_details ->> 'stage';
    continue when v_stage is null;

    v_latin := public.ticket_latin_code(v_ticket.code);
    v_body := format(
      E'Обращение %s: %s\nhttps://cityeye.cityeye-mvp.workers.dev/status/%s',
      v_ticket.code, public.ticket_stage_label(v_stage), v_latin
    );
    v_markup := null;
    if v_stage = 'resolved' and coalesce((v_details ->> 'can_confirm')::boolean, false) then
      v_latin := replace(v_latin, '-', '');
      v_markup := jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
        jsonb_build_object('text', 'Решено', 'callback_data', 'tc:' || v_latin || ':y'),
        jsonb_build_object('text', 'Не решено', 'callback_data', 'tc:' || v_latin || ':n')
      )));
    end if;

    with changed as (
      update public.ticket_subscriptions
      set last_stage = v_stage
      where code = v_ticket.code and last_stage is distinct from v_stage
      returning chat_id
    )
    insert into public.telegram_outbox (chat_id, body, reply_markup)
    select chat_id, v_body, v_markup from changed;
    get diagnostics v_rows = row_count;
    v_total := v_total + v_rows;
  end loop;

  return v_total;
end;
$$;

-- The buttons under a «Решено» message. P0002 if this chat does not follow the
-- ticket; otherwise ticket_confirm decides (P0001 «Ответ уже принят» and so on).
create or replace function public.ticket_confirm_by_chat(p_code text, p_chat_id bigint, p_solved boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.public_tickets%rowtype;
  v_result jsonb;
begin
  select t.* into v_ticket
  from public.public_tickets t
  join public.ticket_subscriptions s on s.code = t.code and s.chat_id = p_chat_id
  where t.code = public.ticket_normalize_code(p_code);
  if not found then
    raise exception 'Обращение не найдено' using errcode = 'P0002';
  end if;

  v_result := public.ticket_confirm(v_ticket.code, v_ticket.secret, p_solved);

  -- The bot answers this chat itself; no second message about the same change.
  update public.ticket_subscriptions
  set last_stage = v_result ->> 'stage'
  where code = v_ticket.code and chat_id = p_chat_id;

  return v_result;
end;
$$;

revoke all on function public.ticket_stage_label(text) from public, anon, authenticated;
revoke all on function public.ticket_latin_code(text) from public, anon, authenticated;
revoke all on function public.ticket_subscribe(text, text, bigint) from public, anon, authenticated;
revoke all on function public.ticket_notify_changes() from public, anon, authenticated;
revoke all on function public.ticket_confirm_by_chat(text, bigint, boolean) from public, anon, authenticated;

grant execute on function public.ticket_stage_label(text) to service_role;
grant execute on function public.ticket_latin_code(text) to service_role;
grant execute on function public.ticket_subscribe(text, text, bigint) to service_role;
grant execute on function public.ticket_notify_changes() to service_role;
grant execute on function public.ticket_confirm_by_chat(text, bigint, boolean) to service_role;

-- Messages go out with the notifications cron (every 2 minutes) that empties telegram_outbox.
select cron.schedule('ticket-notify', '*/2 * * * *', 'select public.ticket_notify_changes()');
