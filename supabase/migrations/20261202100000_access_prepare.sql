-- Step 1 of 2 of closing direct access to data. Only adds things, so the
-- deployed sites keep working. Step 2 (supabase/pending) takes the old access
-- away and must wait until every site runs the code that uses this step.
-- See docs/security/access-rollout.md.

-- 1. Residents' appeal photos are for staff only, so they need a private bucket.
-- There are no storage policies for it: only the server reads and writes it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'appeal-photos', 'appeal-photos', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- A private photo is kept as 'appeal-photos/<key>', never as a URL. Old public
-- URLs stay valid until scripts/migrateAppealPhotos.mjs has moved them.
alter table public.voice_appeals drop constraint if exists voice_appeals_photo_url_check;
alter table public.voice_appeals
  add constraint voice_appeals_photo_url_check check (
    photo_url is null
    or photo_url ~ '^appeal-photos/[A-Za-z0-9._-]+$'
    or photo_url ~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$'
  );

-- 2. The waste rules take the caller from auth.uid(), so they had to be open to
-- everyone, past the site's limits. These versions are for the server only: it
-- checks the session and says who is calling. The rules themselves don't change.
create or replace function public.waste_act_as(p_user_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  -- For this transaction only. Both settings: auth.uid() reads the first one first.
  perform set_config('request.jwt.claim.sub', coalesce(p_user_id::text, ''), true);
  perform set_config(
    'request.jwt.claims',
    case when p_user_id is null then '{}' else jsonb_build_object('sub', p_user_id)::text end,
    true
  );
end;
$$;

create or replace function public.waste_submit_status_as(
  p_user_id uuid,
  p_site_id uuid,
  p_status text,
  p_photo_url text,
  p_demo_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.waste_act_as(p_user_id);
  return public.waste_submit_status(p_site_id, p_status, p_photo_url, p_demo_role);
end;
$$;

create or replace function public.waste_review_task_as(
  p_user_id uuid,
  p_task_id uuid,
  p_approve boolean,
  p_note text,
  p_demo_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.waste_act_as(p_user_id);
  return public.waste_review_task(p_task_id, p_approve, p_note, p_demo_role);
end;
$$;

create or replace function public.waste_import_sites_as(
  p_user_id uuid,
  p_direction_slug text,
  p_rows jsonb,
  p_demo_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.waste_act_as(p_user_id);
  return public.waste_import_sites(p_direction_slug, p_rows, p_demo_role);
end;
$$;

revoke all on function public.waste_act_as(uuid) from public, anon, authenticated;
revoke all on function public.waste_submit_status_as(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.waste_review_task_as(uuid, uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.waste_import_sites_as(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.waste_submit_status_as(uuid, uuid, text, text, text) to service_role;
grant execute on function public.waste_review_task_as(uuid, uuid, boolean, text, text) to service_role;
grant execute on function public.waste_import_sites_as(uuid, text, jsonb, text) to service_role;
