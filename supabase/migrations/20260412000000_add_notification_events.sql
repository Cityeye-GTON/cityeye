-- Notification outbox: events to deliver via email/push/sms.
--
-- We write events synchronously when report state changes (cheap), and a
-- cron worker picks them up and delivers them via the configured channels.
-- This keeps the request path fast and the delivery layer swappable.

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),

  -- Event classification
  kind text not null,                         -- e.g. 'report.status_changed', 'report.assigned'
  report_id uuid references public.reports(id) on delete set null,

  -- Recipient resolution
  recipient_email text,                       -- resolved at write time (snapshot)
  recipient_user_id uuid,                     -- auth.users.id, nullable for anon citizens
  recipient_role text,                        -- 'citizen' | 'government' | 'business'

  -- Delivery payload (rendered at send time)
  subject text,
  body_text text,
  body_html text,
  metadata jsonb not null default '{}'::jsonb,

  -- Delivery state machine
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  last_error text,
  sent_at timestamptz
);

create index if not exists notification_events_status_created_idx
  on public.notification_events (status, created_at)
  where status in ('pending', 'failed');

create index if not exists notification_events_report_idx
  on public.notification_events (report_id);

-- RLS: only service role can read/write. The app never reads notifications
-- directly — they are delivered out-of-band by the cron worker.
alter table public.notification_events enable row level security;

drop policy if exists notification_events_service_all on public.notification_events;
create policy notification_events_service_all
  on public.notification_events
  for all
  to service_role
  using (true)
  with check (true);
