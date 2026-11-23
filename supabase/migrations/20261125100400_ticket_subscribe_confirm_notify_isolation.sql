-- P2 final review:
--   ticket_subscribe also returns can_confirm, so the bot can put the
--   «Решено / Не решено» buttons under its answer when someone subscribes after
--   «Решено» (the notifier will not send that stage again).
--   ticket_notify_changes handles each ticket in its own block: an error in one
--   ticket is logged (raise warning + automation_log rule 'ticket_notify_failed')
--   and the others are still notified.
-- Grants are unchanged: create or replace keeps them (service_role only).

-- Not found (unknown code, wrong or malformed prefix) → null.
-- Demo → {subscribed:false, reason:'demo'}; over 20 → {subscribed:false, reason:'limit'}.
-- Otherwise {subscribed:true, code, stage, updated_at, can_confirm}. Nothing else
-- about the ticket. can_confirm lets the bot put «Решено / Не решено» buttons
-- under the answer when the ticket is already resolved.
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
    'updated_at', v_details -> 'updated_at',
    'can_confirm', coalesce((v_details ->> 'can_confirm')::boolean, false)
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
    -- One bad ticket must not stop the notifications of all others: each ticket
    -- runs in its own block (a subtransaction), so its partial work rolls back.
    begin
      v_details := public.ticket_details(v_ticket);
      v_stage := v_details ->> 'stage';

      if v_stage is not null then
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
      end if;
    exception when others then
      raise warning 'ticket_notify_changes: ticket % failed: % (%)', v_ticket.code, sqlerrm, sqlstate;
      begin
        -- At most one log row per ticket a day: the schedule runs every 2 minutes.
        insert into public.automation_log (direction_id, rule, summary, entity_type, entity_id, details)
        select
          (select d.id from public.directions d where d.slug = v_ticket.territory),
          'ticket_notify_failed',
          format('Уведомление по обращению %s не отправлено: ошибка', v_ticket.code),
          null, null,
          jsonb_build_object('code', v_ticket.code, 'error', sqlerrm, 'sqlstate', sqlstate)
        where not exists (
          select 1 from public.automation_log l
          where l.rule = 'ticket_notify_failed' and l.details ->> 'code' = v_ticket.code
            and l.created_at > now() - interval '1 day'
        );
      exception when others then
        raise warning 'ticket_notify_changes: log for % failed: %', v_ticket.code, sqlerrm;
      end;
    end;
  end loop;

  return v_total;
end;
$$;

