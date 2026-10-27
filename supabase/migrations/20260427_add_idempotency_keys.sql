-- Idempotency keys for POST /api/reports.
-- Offline queue + flaky mobile networks make double-submission likely;
-- the client sends a stable Idempotency-Key header, we cache the result
-- for 24h so retries return the same report instead of creating duplicates.

create table if not exists public.idempotency_keys (
  key text primary key,
  user_id uuid null,
  route text not null,
  status_code integer not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists idempotency_keys_expires_at_idx
  on public.idempotency_keys (expires_at);
