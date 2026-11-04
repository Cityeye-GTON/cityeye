-- Close public write access. Before this, RLS was off on reports and profiles
-- and the anon role (whose key ships in the browser bundle) held DELETE and
-- TRUNCATE on them.

-- Demo rows are the only rows writable without an account. All rows present
-- at this point are hackathon test data, so they become the demo set.
alter table public.reports add column if not exists is_demo boolean not null default false;
update public.reports set is_demo = true;
create index if not exists reports_is_demo_idx on public.reports (is_demo);

alter table public.reports enable row level security;
alter table public.profiles enable row level security;
alter table public.gov_allowlist enable row level security;
alter table public.notification_events enable row level security;
alter table public.idempotency_keys enable row level security;

revoke all on public.reports from anon, authenticated;
revoke all on public.profiles from anon, authenticated;
revoke all on public.gov_allowlist from anon, authenticated;
revoke all on public.notification_events from anon, authenticated;
revoke all on public.idempotency_keys from anon, authenticated;

grant select, insert, update on public.reports to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert on public.idempotency_keys to authenticated;

drop policy if exists "Demo rows can be created without an account" on public.reports;
create policy "Demo rows can be created without an account"
on public.reports
for insert
to anon
with check (is_demo = true);

drop policy if exists "Demo rows can be updated without an account" on public.reports;
create policy "Demo rows can be updated without an account"
on public.reports
for update
to anon
using (is_demo = true)
with check (is_demo = true);

drop policy if exists "Users can read own idempotency keys" on public.idempotency_keys;
create policy "Users can read own idempotency keys"
on public.idempotency_keys
for select
to authenticated
using (user_id = auth.uid());

drop policy if exists "Users can create own idempotency keys" on public.idempotency_keys;
create policy "Users can create own idempotency keys"
on public.idempotency_keys
for insert
to authenticated
with check (user_id = auth.uid());

-- Photos are evidence: uploads stay open (residents have no account), but an
-- uploaded file can no longer be overwritten.
drop policy if exists "Public can update reports images" on storage.objects;

update storage.buckets
set
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
where id = 'reports-images';
