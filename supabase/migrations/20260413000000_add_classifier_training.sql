-- Classifier training data: gold labels + embeddings + kNN RPC.
--
-- The zero-shot Qwen classifier in stepClassify() now augments its prompt
-- with dynamically-retrieved verified exemplars from this table, and can
-- short-circuit the LLM entirely when the nearest neighbours agree.

create extension if not exists vector;

-- Gold label set by a government/operator user when they mark a report as
-- verified. The AI-predicted `type` stays as-is so we can measure drift.
alter table if exists public.reports
  add column if not exists verified_type text;

alter table if exists public.reports
  add column if not exists verified_at timestamptz;

alter table if exists public.reports
  add column if not exists verified_by uuid;

-- 1024-dim vector matches the Alem text-1024 embedder currently in use.
alter table if exists public.reports
  add column if not exists embedding vector(1024);

create index if not exists idx_reports_verified_type
  on public.reports (verified_type)
  where verified_type is not null;

-- ivfflat cosine index. `lists=100` is a reasonable default for ≤100k rows;
-- bump to sqrt(row_count) once the dataset grows. Run ANALYZE after bulk
-- backfill to let the planner pick the index.
create index if not exists idx_reports_embedding_cosine
  on public.reports
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

-- kNN RPC: returns the most similar verified exemplars for a query vector.
-- Security: SQL is stable and reads only verified labels, so exposing it to
-- authenticated clients is fine. Service role always works.
create or replace function public.match_classifier_exemplars(
  query_embedding vector(1024),
  match_count int default 8,
  min_similarity float default 0.55
)
returns table (
  id uuid,
  verified_type text,
  type text,
  title text,
  address text,
  comment text,
  ai_comment text,
  similarity float
)
language sql
stable
as $$
  select
    r.id,
    r.verified_type,
    r.type,
    r.title,
    r.address,
    r.comment,
    r.ai_comment,
    1 - (r.embedding <=> query_embedding) as similarity
  from public.reports r
  where r.embedding is not null
    and r.verified_type is not null
    and (1 - (r.embedding <=> query_embedding)) >= min_similarity
  order by r.embedding <=> query_embedding asc
  limit match_count;
$$;

grant execute on function public.match_classifier_exemplars(vector, int, float)
  to anon, authenticated, service_role;
