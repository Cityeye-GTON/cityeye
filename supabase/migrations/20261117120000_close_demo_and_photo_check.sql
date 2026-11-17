-- Hardening before real pilots.

-- 1. Demo roles off in both directions. With demo_enabled anyone could call the
-- rule functions with p_demo_role = 'akimat' and act as staff on demo rows.
-- Residents keep reporting: without a demo role they act as residents.
update public.directions
set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('demo_enabled', false)
where slug in ('waste-konaev', 'voice-abai');

-- 2. A photo must be a file in this project's own storage. The old pattern was
-- not anchored at the start, so any outside address ending the same way passed.
create or replace function public.waste_require_photo(p_url text, p_label text)
returns void
language plpgsql
immutable
set search_path to 'public'
as $function$
begin
  if p_url is null
     or p_url !~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$'
  then
    raise exception 'Нужно фото %', p_label using errcode = 'P0001';
  end if;
end;
$function$;
