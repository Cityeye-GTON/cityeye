-- Directions are the top level of the product: each one is a workspace with
-- its own map, data, roles and screens. Adding a direction means adding a row
-- here and, if it needs new behaviour, a module in lib/directions/modules.js.

create table if not exists public.directions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  region text not null,
  module text not null,
  map_lat double precision not null,
  map_lng double precision not null,
  map_zoom integer not null default 11,
  -- Rule parameters (deadlines, thresholds). Read by rules, never hardcoded.
  settings jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.directions enable row level security;

-- Supabase grants new tables to anon by default, including TRUNCATE.
revoke all on public.directions from anon, authenticated;
grant select on public.directions to anon, authenticated;

drop policy if exists "Active directions are public" on public.directions;
create policy "Active directions are public"
on public.directions
for select
to anon, authenticated
using (is_active = true);

insert into public.directions (slug, name, region, module, map_lat, map_lng, map_zoom, settings, sort_order)
values
  (
    'waste-konaev',
    'Мониторинг мусорных площадок',
    'Қонаев',
    'waste_sites',
    43.8667,
    77.0667,
    11,
    '{"status_stale_hours": 24, "carrier_deadline_hours": 24}'::jsonb,
    10
  ),
  (
    'voice-abai',
    'Голос района',
    'область Абай',
    'district_voice',
    49.3,
    80.5,
    7,
    '{"systemic_min_reports": 5, "systemic_radius_m": 300, "systemic_window_days": 30}'::jsonb,
    20
  )
on conflict (slug) do nothing;
