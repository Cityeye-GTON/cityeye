-- Calibration log for AI predictions.
--
-- Every triaged report writes one row with predicted confidence + feature
-- snapshot. When a verifier later marks status=verified (and possibly
-- corrects verified_type), a trigger stamps `was_correct`. Once we have
-- enough labelled pairs (~500+), run isotonic regression over these rows
-- offline to replace the rule-based priors in backend/src/confidence.js.
--
-- Fail-soft: if this table is absent the pipeline still works, we simply
-- skip the record.

create table if not exists public.ai_predictions_calibration (
  id uuid primary key default gen_random_uuid(),
  report_id uuid references public.reports(id) on delete cascade,
  created_at timestamptz not null default now(),

  -- prediction at triage time
  predicted_score numeric not null,        -- 0..1
  predicted_label text not null,           -- certain|probable|uncertain
  predicted_type text,                     -- what classifier said
  features jsonb not null,                 -- snapshot of signals

  -- ground truth (filled when verifier confirms/corrects)
  verified_at timestamptz,
  verified_type text,
  was_correct boolean                      -- predicted_type == verified_type
);

create index if not exists idx_calibration_report on public.ai_predictions_calibration(report_id);
create index if not exists idx_calibration_created on public.ai_predictions_calibration(created_at desc);
create index if not exists idx_calibration_labeled on public.ai_predictions_calibration(was_correct)
  where was_correct is not null;

-- Trigger on reports: when verified_type is set, mark the calibration row
-- with was_correct = (predicted_type == verified_type).
create or replace function public.stamp_calibration_outcome()
returns trigger
language plpgsql
as $$
begin
  if new.verified_type is not null
     and (old.verified_type is null or old.verified_type is distinct from new.verified_type) then
    update public.ai_predictions_calibration
      set verified_at = coalesce(new.verified_at, now()),
          verified_type = new.verified_type,
          was_correct = (predicted_type = new.verified_type)
      where report_id = new.id
        and was_correct is null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reports_stamp_calibration on public.reports;
create trigger trg_reports_stamp_calibration
  after update on public.reports
  for each row
  execute function public.stamp_calibration_outcome();

-- RLS: only service_role writes; authenticated can read their own reports'
-- rows. For now keep it service-role-only; analytics queries go via RPC.
alter table public.ai_predictions_calibration enable row level security;

drop policy if exists calibration_service_only on public.ai_predictions_calibration;
create policy calibration_service_only on public.ai_predictions_calibration
  for all
  to service_role
  using (true)
  with check (true);
