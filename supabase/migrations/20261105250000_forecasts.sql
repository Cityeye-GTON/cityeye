-- Forecasts from plain statistics, so each can be explained in a sentence. They only
-- inform: nothing here creates a task or changes a status. A site or topic with too
-- little history gets no forecast rather than a guess.

-- When a site is likely to overflow: the usual time from being cleaned to overflowing.
create or replace function public.waste_site_forecast(p_direction_id uuid)
returns table (
  site_id uuid,
  interval_hours numeric,
  samples integer,
  steady boolean,
  last_clean_at timestamptz,
  predicted_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with ordered as (
    select r.site_id, r.status, r.created_at,
      max(r.created_at) filter (where r.status = 'clean')
        over (partition by r.site_id order by r.created_at) as clean_at
    from public.waste_status_reports r
    join public.waste_sites s on s.id = r.site_id
    where s.direction_id = p_direction_id and s.is_active
      and r.created_at > now() - interval '90 days'
  ),
  cycles as (
    select o.site_id, o.clean_at, min(o.created_at) as overflow_at
    from ordered o
    where o.status = 'overflowing' and o.clean_at is not null
    group by o.site_id, o.clean_at
  ),
  stats as (
    select c.site_id, count(*)::integer as samples,
      percentile_cont(0.5) within group (order by extract(epoch from c.overflow_at - c.clean_at) / 3600) as median_h,
      percentile_cont(0.75) within group (order by extract(epoch from c.overflow_at - c.clean_at) / 3600)
        - percentile_cont(0.25) within group (order by extract(epoch from c.overflow_at - c.clean_at) / 3600) as spread_h
    from cycles c
    group by c.site_id
    having count(*) >= 3
  ),
  latest as (
    select o.site_id, max(o.clean_at) as clean_at from ordered o group by o.site_id
  )
  select st.site_id, round(st.median_h::numeric, 1), st.samples,
    st.spread_h <= st.median_h * 0.5, l.clean_at,
    l.clean_at + make_interval(secs => st.median_h * 3600)
  from stats st
  join latest l on l.site_id = st.site_id
  join public.waste_sites s on s.id = st.site_id
  where s.current_status in ('clean', 'full') and l.clean_at is not null
  order by 6;
$$;

-- Open tasks unlikely to make it: past the usual reaction time, or nearly out of time.
create or replace function public.waste_task_risks(p_direction_id uuid)
returns table (task_id uuid, site_id uuid, usual_hours numeric)
language sql
stable
security definer
set search_path = public
as $$
  with history as (
    select percentile_cont(0.5) within group (order by extract(epoch from t.after_photo_at - t.created_at) / 3600) as usual_h,
      count(*) as n
    from public.waste_tasks t
    join public.waste_sites s on s.id = t.site_id
    where s.direction_id = p_direction_id and t.after_photo_at is not null
      and t.created_at > now() - interval '90 days'
  )
  select t.id, t.site_id, round(h.usual_h::numeric, 1)
  from public.waste_tasks t
  join public.waste_sites s on s.id = t.site_id
  cross join history h
  where s.direction_id = p_direction_id and t.status = 'open' and t.due_at > now()
    and (
      (h.n >= 5 and t.created_at + make_interval(secs => h.usual_h * 3600) > t.due_at)
      or now() > t.due_at - (t.due_at - t.created_at) * 0.25
    )
  order by t.due_at;
$$;

-- Appeals gathering near each other that haven't yet reached the systemic rule.
create or replace function public.voice_near_systemic(p_direction_id uuid)
returns table (topic_id uuid, district_id uuid, appeals integer, needed integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_settings jsonb;
  v_min integer;
  v_radius numeric;
  v_days numeric;
begin
  select settings into v_settings from public.directions where id = p_direction_id;
  v_min := coalesce((v_settings ->> 'systemic_min_reports')::integer, 5);
  v_radius := coalesce((v_settings ->> 'systemic_radius_m')::numeric, 300);
  v_days := coalesce((v_settings ->> 'systemic_window_days')::numeric, 30);

  return query
  with waiting as (
    select a.id, a.topic_id, a.district_id, a.lat, a.lng, a.is_demo
    from public.voice_appeals a
    where a.direction_id = p_direction_id and a.problem_id is null and a.lat is not null
      and a.created_at > now() - make_interval(secs => v_days * 86400)
  ),
  neighbours as (
    select w.topic_id, w.district_id, (
      select count(*)::integer from waiting o
      where o.topic_id = w.topic_id and o.is_demo = w.is_demo
        and public.voice_distance_m(w.lat, w.lng, o.lat, o.lng) <= v_radius
    ) as appeals
    from waiting w
  )
  select n.topic_id, n.district_id, max(n.appeals)::integer, v_min
  from neighbours n
  where n.appeals >= greatest(2, ceil(v_min * 0.6)) and n.appeals < v_min
  group by n.topic_id, n.district_id
  order by 3 desc;
end;
$$;

-- Topics that grew three weeks in a row.
create or replace function public.voice_topic_trends(p_direction_id uuid)
returns table (topic_id uuid, two_weeks_ago integer, last_week integer, this_week integer)
language sql
stable
security definer
set search_path = public
as $$
  with counts as (
    select a.topic_id,
      count(*) filter (where a.created_at > now() - interval '7 days')::integer as w1,
      count(*) filter (where a.created_at <= now() - interval '7 days' and a.created_at > now() - interval '14 days')::integer as w2,
      count(*) filter (where a.created_at <= now() - interval '14 days')::integer as w3
    from public.voice_appeals a
    where a.direction_id = p_direction_id and a.created_at > now() - interval '21 days'
    group by a.topic_id
  )
  select c.topic_id, c.w3, c.w2, c.w1 from counts c
  where c.w1 > c.w2 and c.w2 > c.w3 and c.w1 >= 3
  order by c.w1 desc;
$$;

-- Sent after the morning summary, and only when there's something to expect.
create or replace function public.direction_send_forecasts()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction public.directions%rowtype;
  v_a integer;
  v_b integer;
  v_ru text;
  v_kk text;
  v_sent integer;
  v_total integer := 0;
begin
  for v_direction in select * from public.directions where is_active loop
    if v_direction.module = 'waste_sites' then
      select count(*) into v_a from public.waste_site_forecast(v_direction.id) f
      where f.predicted_at < now() + interval '2 days';
      select count(*) into v_b from public.waste_task_risks(v_direction.id);
      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nВероятно переполнятся за 2 дня: %s\nМогут не успеть к сроку: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\n2 күнде толып кетуі мүмкін: %s\nМерзімге үлгермеуі мүмкін: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    else
      select count(*) into v_a from public.voice_near_systemic(v_direction.id);
      select count(*) into v_b from public.voice_topic_trends(v_direction.id);
      continue when v_a = 0 and v_b = 0;
      v_ru := format(E'Прогноз: %s\nСкоро могут стать системными: %s\nТемы растут третью неделю: %s', v_direction.name, v_a, v_b);
      v_kk := format(E'Болжам: %s\nЖақында жүйелі болуы мүмкін: %s\nҮшінші апта өсіп жатқан тақырыптар: %s', coalesce(v_direction.name_kk, v_direction.name), v_a, v_b);
    end if;

    insert into public.telegram_outbox (chat_id, body)
    select r.chat_id, case when s.lang = 'kk' then v_kk else v_ru end
    from (
      select c.chat_id from public.direction_members m
      join public.telegram_user_chats c on c.user_id = m.user_id
      where m.direction_id = v_direction.id and m.role in ('akimat', 'inspector')
    ) r
    left join public.telegram_sessions s on s.chat_id = r.chat_id;

    get diagnostics v_sent = row_count;
    v_total := v_total + v_sent;
  end loop;

  return jsonb_build_object('sent', v_total);
end;
$$;

revoke all on function public.waste_site_forecast(uuid) from public, anon, authenticated;
revoke all on function public.waste_task_risks(uuid) from public, anon, authenticated;
revoke all on function public.voice_near_systemic(uuid) from public, anon, authenticated;
revoke all on function public.voice_topic_trends(uuid) from public, anon, authenticated;
revoke all on function public.direction_send_forecasts() from public, anon, authenticated;
grant execute on function public.waste_site_forecast(uuid) to service_role;
grant execute on function public.waste_task_risks(uuid) to service_role;
grant execute on function public.voice_near_systemic(uuid) to service_role;
grant execute on function public.voice_topic_trends(uuid) to service_role;

select cron.schedule('daily-forecast', '2 4 * * *', 'select public.direction_send_forecasts()');
