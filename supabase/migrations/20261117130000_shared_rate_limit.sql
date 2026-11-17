-- A limit every copy of the site shares. The site runs as many Cloudflare
-- copies, each with its own memory, so an in-memory limit alone can be dodged.
-- The subject is a hash, never an IP address itself.

create table if not exists public.rate_limit_hits (
  bucket text not null,
  subject text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, subject, window_start)
);

create index if not exists rate_limit_hits_window_idx on public.rate_limit_hits (window_start);

alter table public.rate_limit_hits enable row level security;
-- No policies: only the server, with the service key, reads and writes it.

create or replace function public.rate_limit_take(
  p_bucket text,
  p_subject text,
  p_max integer,
  p_window_sec integer
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_window timestamptz := to_timestamp(
    floor(extract(epoch from now()) / p_window_sec) * p_window_sec
  );
  v_hits integer;
begin
  insert into public.rate_limit_hits (bucket, subject, window_start, hits)
  values (p_bucket, p_subject, v_window, 1)
  on conflict (bucket, subject, window_start)
  do update set hits = public.rate_limit_hits.hits + 1
  returning hits into v_hits;

  -- Now and then, forget windows older than a day.
  if random() < 0.02 then
    delete from public.rate_limit_hits where window_start < now() - interval '1 day';
  end if;

  return v_hits <= p_max;
end;
$function$;

revoke all on function public.rate_limit_take(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_take(text, text, integer, integer) to service_role;
