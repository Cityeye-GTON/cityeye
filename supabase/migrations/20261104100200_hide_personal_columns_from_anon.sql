-- Public readers must not see who filed a report. RLS filters rows, not
-- columns, so this uses column privileges: anon may read every column of
-- reports except user_email and user_name.
--
-- A column added to reports later is invisible to anon until granted here.
--
-- Apply only after the app version that stops selecting these columns as anon
-- is deployed, otherwise older deployments get "permission denied" on reads.

revoke select on public.reports from anon;

do $$
declare
  public_columns text;
begin
  select string_agg(quote_ident(column_name), ', ')
  into public_columns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'reports'
    and column_name not in ('user_email', 'user_name');

  execute format('grant select (%s) on public.reports to anon', public_columns);
end;
$$;
