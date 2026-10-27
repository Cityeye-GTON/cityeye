-- AI pipeline runs: per-request structured log for cost & latency analytics.
-- Filled fire-and-forget by /api/analyze. Missing rows are not fatal.

create table if not exists public.ai_pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  report_id uuid null references public.reports(id) on delete set null,

  total_ms integer not null,
  deadline_ms integer null,
  deadline_exceeded boolean not null default false,

  classifier_source text null,
  ai_route text null,
  severity text null,
  priority_score integer null,
  confidence_score integer null,

  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  llm_calls integer not null default 0,
  fallback_used boolean not null default false,
  providers text[] null,

  steps jsonb null,
  budget_snapshot jsonb null,
  error text null
);

create index if not exists ai_pipeline_runs_created_at_idx
  on public.ai_pipeline_runs (created_at desc);

create index if not exists ai_pipeline_runs_classifier_source_idx
  on public.ai_pipeline_runs (classifier_source);

create index if not exists ai_pipeline_runs_route_idx
  on public.ai_pipeline_runs (ai_route);
