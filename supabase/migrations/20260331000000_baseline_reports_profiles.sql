-- Baseline: core tables as they exist on the live project (captured 2026-11-04).
-- The original hackathon tables were created by hand, so no earlier migration
-- could build the database from scratch. Everything here is idempotent.

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_email text,
  user_name text,
  type text,
  severity text,
  priority_score integer,
  ai_comment text,
  recommended_action text,
  estimated_fix_time text,
  responsible_dept text,
  address text,
  lat double precision,
  lng double precision,
  status text default 'new',
  image_url text,
  created_at timestamp without time zone default now()
);

create table if not exists public.profiles (
  id uuid primary key,
  email text,
  name text,
  role text,
  avatar text,
  created_at timestamp without time zone default now()
);

-- Columns the app expects but the hand-made profiles table never got.
-- 20260404000000 skips them because its CREATE TABLE IF NOT EXISTS is a no-op.
alter table public.profiles
  add column if not exists status text not null default 'active',
  add column if not exists full_name text,
  add column if not exists avatar_url text,
  add column if not exists organization_name text,
  add column if not exists position text,
  add column if not exists district text,
  add column if not exists updated_at timestamptz not null default now();

update public.profiles set full_name = name where full_name is null;
update public.profiles set avatar_url = avatar where avatar_url is null;

alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles
  add constraint profiles_status_check
  check (status in ('active', 'pending_approval', 'disabled'));
