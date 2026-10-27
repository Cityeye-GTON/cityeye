-- Case-based reasoning: historical resolved/verified reports are used to
-- enrich routing decisions in aiPipeline.stepRoute(). The KB gives the
-- *normative* owner (who should handle it); history gives the *empirical*
-- closer (who actually closed similar cases) and the real fix time.
--
-- Requires pgvector + the embedding column from 20260413_add_classifier_training.sql.

-- --------------------------------------------------------------
-- resolved_at: stamped once when a report transitions to resolved/verified.
-- --------------------------------------------------------------

alter table if exists public.reports
  add column if not exists resolved_at timestamptz;

-- Backfill: for already-closed rows we approximate resolved_at with
-- verified_at (if present) else updated_at. Safe idempotent update.
update public.reports
  set resolved_at = coalesce(verified_at, updated_at)
  where resolved_at is null
    and status in ('resolved', 'verified');

-- Trigger: stamp resolved_at on the first transition into resolved/verified.
create or replace function public.stamp_resolved_at()
returns trigger
language plpgsql
as $$
begin
  if new.status in ('resolved', 'verified')
     and (old.status is null or old.status not in ('resolved', 'verified'))
     and new.resolved_at is null then
    new.resolved_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reports_stamp_resolved_at on public.reports;
create trigger trg_reports_stamp_resolved_at
  before update on public.reports
  for each row
  execute function public.stamp_resolved_at();

create index if not exists idx_reports_resolved_at
  on public.reports (resolved_at)
  where resolved_at is not null;

-- --------------------------------------------------------------
-- RPC: kNN over resolved cases of the same type.
-- Returns empirical department + hours_to_close for each neighbour.
-- --------------------------------------------------------------

create or replace function public.match_resolved_cases(
  query_embedding vector(1024),
  filter_type text,
  match_count int default 5,
  min_similarity float default 0.60
)
returns table (
  id uuid,
  type text,
  verified_type text,
  severity text,
  address text,
  responsible_dept text,
  assigned_org_name text,
  hours_to_close numeric,
  resolved_at timestamptz,
  similarity float
)
language sql
stable
as $$
  select
    r.id,
    r.type,
    r.verified_type,
    r.severity,
    r.address,
    r.responsible_dept,
    r.assigned_org_name,
    extract(epoch from (r.resolved_at - r.created_at)) / 3600.0 as hours_to_close,
    r.resolved_at,
    1 - (r.embedding <=> query_embedding) as similarity
  from public.reports r
  where r.embedding is not null
    and r.resolved_at is not null
    and r.status in ('resolved', 'verified')
    and (filter_type is null or coalesce(r.verified_type, r.type) = filter_type)
    and (1 - (r.embedding <=> query_embedding)) >= min_similarity
  order by r.embedding <=> query_embedding asc
  limit match_count;
$$;

grant execute on function public.match_resolved_cases(vector, text, int, float)
  to anon, authenticated, service_role;
