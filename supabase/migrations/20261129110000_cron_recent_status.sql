-- Read-only: how the scheduled jobs did in the last N minutes, per active job.
-- For demo:check (npm run demo:check). cron.job_run_details is not reachable
-- through the API, so the service reads it through this function.

create or replace function public.cron_recent_status(p_minutes integer default 15)
returns table (
  jobname text,
  schedule text,
  runs integer,
  failed integer,
  last_status text,
  last_start timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    j.jobname::text,
    j.schedule::text,
    count(d.runid)::integer as runs,
    (count(d.runid) filter (where d.status = 'failed'))::integer as failed,
    (array_agg(d.status order by d.start_time desc))[1]::text as last_status,
    max(d.start_time) as last_start
  from cron.job j
  left join cron.job_run_details d
    on d.jobid = j.jobid
   and d.start_time > now() - make_interval(mins => greatest(coalesce(p_minutes, 15), 1))
  where j.active
  group by j.jobid, j.jobname, j.schedule
  order by j.jobname
$$;

revoke all on function public.cron_recent_status(integer) from public, anon, authenticated;
grant execute on function public.cron_recent_status(integer) to service_role;
