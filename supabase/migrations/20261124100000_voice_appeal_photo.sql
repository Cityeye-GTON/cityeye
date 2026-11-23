-- A resident's appeal from the residents' site comes with a photo, as on the
-- original CityEye form. Only photos from this project's own storage are
-- accepted, the same rule as for the waste sites. Photos are for staff only:
-- the public view of «Голос района» shows no appeal content.

alter table public.voice_appeals add column if not exists photo_url text;

alter table public.voice_appeals drop constraint if exists voice_appeals_photo_url_check;
alter table public.voice_appeals
  add constraint voice_appeals_photo_url_check check (
    photo_url is null
    or photo_url ~ '^https://dvwfjpqbnusjegwtpyau\.supabase\.co/storage/v1/object/public/reports-images/[A-Za-z0-9._-]+$'
  );
