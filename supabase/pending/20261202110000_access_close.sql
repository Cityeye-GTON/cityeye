-- Step 2 of 2 of closing direct access to data. NOT applied automatically.
-- Apply only when every site (public, abai, konaev and Vercel, if it is still
-- used) runs the code that came with 20261202100000_access_prepare.sql, then
-- move this file to supabase/migrations. See docs/security/access-rollout.md.
--
-- After this the browser reaches only: its own profile, the list of directions,
-- and the non-personal columns of reports (needed for live updates). Everything
-- else goes through the site's API, which checks roles and limits.

-- 1. reports: nobody writes directly, and no account reads who filed a report.
drop policy if exists "Demo rows can be created without an account" on public.reports;
drop policy if exists "Demo rows can be updated without an account" on public.reports;
drop policy if exists "Authenticated users can create reports" on public.reports;
drop policy if exists "Managed users can update reports" on public.reports;

revoke all on public.reports from public, anon, authenticated;

do $$
declare
  public_columns text;
begin
  select string_agg(quote_ident(column_name), ', ')
  into public_columns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'reports'
    and column_name not in ('user_email', 'user_name');

  execute format('revoke select (user_email, user_name) on public.reports from anon, authenticated');
  execute format('grant select (%s) on public.reports to anon, authenticated', public_columns);
end;
$$;

-- 2. The journal, the waste tables: staff see them through the site.
drop policy if exists "Public read" on public.automation_log;
drop policy if exists "Public read" on public.waste_tasks;
drop policy if exists "Public read" on public.waste_status_reports;
drop policy if exists "Public read" on public.waste_sites;
revoke all on public.automation_log, public.waste_tasks, public.waste_status_reports, public.waste_sites
  from public, anon, authenticated;

-- 3. Internal tables that still had Supabase's default grants. RLS does not
-- stop TRUNCATE, so the grants themselves must go. The live database was never
-- given the two AI tables, so each one is closed only where it exists.
revoke all on public.rate_limit_hits from public, anon, authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['ai_pipeline_runs', 'ai_predictions_calibration'] loop
    if to_regclass(format('public.%I', table_name)) is not null then
      execute format('alter table public.%I enable row level security', table_name);
      execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    end if;
  end loop;
end;
$$;

-- 4. The rules can only be called by the server.
revoke all on function public.waste_submit_status(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.waste_review_task(uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.waste_import_sites(text, jsonb, text) from public, anon, authenticated;
-- The Telegram bot calls this one directly.
grant execute on function public.waste_submit_status(uuid, text, text, text) to service_role;

-- It told anyone whether an email belongs to the akimat's staff. Nothing uses it.
revoke all on function public.check_gov_allowlist(text) from public, anon, authenticated;

-- 5. A photo must exist, not just look like an address of one.
create or replace function public.waste_require_photo(p_url text, p_label text)
returns void
language plpgsql
stable
set search_path to 'public'
as $function$
begin
  if p_url is null
     or p_url !~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$'
     or not exists (
       select 1 from storage.objects
       where bucket_id = 'reports-images'
         and name = substring(p_url from '[^/]+$')
     )
  then
    raise exception 'Нужно фото %', p_label using errcode = 'P0001';
  end if;
end;
$function$;

-- 6. Storage: no listing and no direct uploads. A public bucket still serves a
-- file to whoever has its exact address, so photos on the map keep working.
drop policy if exists "Public can view reports images" on storage.objects;
drop policy if exists "Public can upload reports images" on storage.objects;
drop policy if exists "Public can update reports images" on storage.objects;
