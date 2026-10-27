-- Add structured error metadata to ai_pipeline_runs.
--
-- Background: `error` (text) captures the message; we also want the
-- LLMTransportError `kind` (timeout, breaker_open, network, rate_limit,
-- server, client) and HTTP status so admin/metrics can break out failure
-- modes without parsing the message string.
--
-- Backwards compatible: jsonb null default — existing rows stay valid,
-- old recorders continue to write the same fields they always did.

alter table public.ai_pipeline_runs
  add column if not exists error_meta jsonb null;
