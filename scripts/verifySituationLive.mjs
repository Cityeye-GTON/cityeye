#!/usr/bin/env node
/**
 * Checks the situation center figures against the LIVE database (read-only).
 *
 * It calls readVoiceSituation('voice-abai') and readWasteSituation('waste-konaev')
 * (the same code the API answers with) and counts the same figures again from
 * the tables with the service key. The expected side is written here on purpose:
 * it does not import lib/server/situation.js, and it reads every row of the
 * direction (no 60-day window), so a mistake in the calculation or in the
 * reader's filters cannot hide itself.
 *
 * Compared: every kpi number, the hot list (first 5, in order) and the ratings
 * (rows, order, totals). Rules: «закрыто без работ» (dismissed) is neither open
 * nor solved; an empty average is null; waste «переполнено» counts only fresh
 * statuses (directions.settings.status_stale_hours, 24 h by default; a site
 * without status_at is fresh), and stale_sites is the map's «нет свежих данных».
 * Demo rows are included, as on the cabinet map.
 *
 * Run: node --env-file=.env.local scripts/verifySituationLive.mjs
 * Exit 0: everything matches. Exit 1: any mismatch. Exit 2: setup / read error.
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (.env.local).');
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const { readVoiceSituation, readWasteSituation } = await import('../lib/server/situationRead.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const PAGE = 1000;

// ---- helpers, independent of the app's code ----

const ms = (value) => {
  const t = Date.parse(value ?? '');
  return Number.isFinite(t) ? t : null;
};
const round1 = (n) => Math.round(n * 10) / 10;
const avg = (values) =>
  values.length === 0 ? null : round1(values.reduce((a, b) => a + b, 0) / values.length);
const pct = (part, total) => (total === 0 ? null : Math.round((part / total) * 100));
const inRange = (t, from, to) => t !== null && t >= from && t <= to;
const txt = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'ru');

async function all(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

async function direction(slug) {
  const { data, error } = await db
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .single();
  if (error) throw new Error(`${slug}: ${error.message}`);
  return data;
}

// ---- comparison ----

let mismatches = 0;
let checks = 0;
function same(label, actual, expected) {
  checks += 1;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`  ok    ${label}: ${a}`);
  } else {
    mismatches += 1;
    console.log(`  DIFF  ${label}: app ${a}, db ${e}`);
  }
}

// ---- voice: Абай ----

async function expectedVoice(now) {
  const dir = await direction('voice-abai');
  const byDir = (table, cols) =>
    all(() => db.from(table).select(cols).eq('direction_id', dir.id).order('id'));
  const [problems, appeals, services, districts, topics] = await Promise.all([
    byDir(
      'voice_problems',
      'id,status,due_at,resolved_at,created_at,appeal_count,service_id,district_id,topic_id',
    ),
    byDir('voice_appeals', 'id,created_at,district_id'),
    byDir('voice_services', 'id,name'),
    byDir('voice_districts', 'id,name'),
    byDir('voice_topics', 'id,name'),
  ]);
  const statuses = {};
  for (const p of problems) statuses[p.status] = (statuses[p.status] ?? 0) + 1;
  console.log(
    `  (db rows: ${problems.length} problems ${JSON.stringify(statuses)}, ${appeals.length} appeals)`,
  );

  const open = problems.filter((p) => p.status === 'open');
  const solved = problems.filter((p) => p.status === 'resolved');
  const late = (p) => ms(p.due_at) !== null && ms(p.due_at) < now;
  const d7 = now - 7 * DAY;
  const d14 = now - 14 * DAY;
  const d30 = now - 30 * DAY;
  const solvedIn = (from, to) => solved.filter((p) => inRange(ms(p.resolved_at), from, to));
  const solved30 = solvedIn(d30, now);
  const daysOf = (p) => (ms(p.resolved_at) - ms(p.created_at)) / DAY;
  const intime = (p) => ms(p.due_at) !== null && ms(p.resolved_at) <= ms(p.due_at);
  const appealsIn = (from, to) => appeals.filter((a) => inRange(ms(a.created_at), from, to));

  const kpi = {
    open: open.length,
    overdue: open.filter(late).length,
    new_appeals_7d: {
      value: appealsIn(d7, now).length,
      prev: appealsIn(d14, d7 - 1).length,
    },
    resolved_7d: { value: solvedIn(d7, now).length, prev: solvedIn(d14, d7 - 1).length },
    avg_days_30d: avg(solved30.filter((p) => ms(p.created_at) !== null).map(daysOf)),
    systemic: open.filter((p) => (p.appeal_count ?? 0) >= 5).length,
  };

  const name = (rows) => new Map(rows.map((r) => [r.id, r.name]));
  const sName = name(services);
  const dName = name(districts);
  const tName = name(topics);
  const rank = (p) => {
    const due = ms(p.due_at);
    if (due === null) return [2, 0];
    return [due < now ? 0 : 1, due];
  };
  const hot = [...open]
    .sort((a, b) => {
      const [ga, da] = rank(a);
      const [gb, db_] = rank(b);
      return (
        ga - gb || da - db_ || (b.appeal_count ?? 0) - (a.appeal_count ?? 0) || txt(a.id, b.id)
      );
    })
    .slice(0, 5)
    .map((p) => {
      const due = ms(p.due_at);
      const row = {
        id: p.id,
        topic: tName.get(p.topic_id) ?? 'Без темы',
        district: dName.get(p.district_id) ?? 'Без района',
        service: sName.get(p.service_id) ?? 'Без службы',
      };
      if (due !== null && due < now) row.overdue_days = Math.max(1, Math.floor((now - due) / DAY));
      else if (due !== null) row.due_in_days = Math.max(0, Math.ceil((due - now) / DAY));
      row.appeal_count = p.appeal_count ?? 0;
      return row;
    });

  const live = problems.filter((p) => p.status !== 'dismissed');
  const serviceOf = (match, label) => {
    const done = solved30.filter(match);
    return {
      name: label,
      resolved_30d: done.length,
      on_time_pct: pct(done.filter(intime).length, done.length),
      overdue: open.filter(match).filter(late).length,
      avg_days_30d: avg(done.map(daysOf)),
    };
  };
  const svc = services.map((s) => serviceOf((p) => p.service_id === s.id, s.name));
  const noSvc = (p) => !sName.has(p.service_id);
  if (live.some(noSvc)) svc.push(serviceOf(noSvc, 'Без службы'));
  svc.sort(
    (a, b) => b.overdue - a.overdue || a.resolved_30d - b.resolved_30d || txt(a.name, b.name),
  );

  const districtOf = (match, label) => ({
    name: label,
    appeals_30d: appealsIn(d30, now).filter(match).length,
    open: open.filter(match).length,
    overdue: open.filter(match).filter(late).length,
  });
  const dis = districts.map((d) => districtOf((x) => x.district_id === d.id, d.name));
  const noDis = districtOf((x) => !dName.has(x.district_id), 'Без района');
  if (noDis.open > 0 || noDis.appeals_30d > 0) dis.push(noDis);
  dis.sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.open - a.open ||
      b.appeals_30d - a.appeals_30d ||
      txt(a.name, b.name),
  );

  return { kpi, hot, services: svc, districts: dis };
}

// ---- waste: Қонаев ----

async function expectedWaste(now) {
  const dir = await direction('waste-konaev');
  const staleHours = Number(dir.settings?.status_stale_hours) || 24;
  const sites = await all(() =>
    db
      .from('waste_sites')
      .select('id,code,address,is_active,current_status,status_at')
      .eq('direction_id', dir.id)
      .order('id'),
  );
  const activeSites = sites.filter((s) => s.is_active === true);
  const ids = activeSites.map((s) => s.id);
  const tasks = [];
  const reports = [];
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    tasks.push(
      ...(await all(() =>
        db
          .from('waste_tasks')
          .select('id,site_id,status,due_at,created_at,closed_at')
          .in('site_id', part)
          .order('id'),
      )),
    );
    reports.push(
      ...(await all(() =>
        db
          .from('waste_status_reports')
          .select('id,site_id,status,created_at')
          .in('site_id', part)
          .order('id'),
      )),
    );
  }
  console.log(
    `  (db rows: ${activeSites.length}/${sites.length} active sites, ${tasks.length} tasks, ${reports.length} reports, stale after ${staleHours} h)`,
  );

  const stale = (s) => ms(s.status_at) !== null && now - ms(s.status_at) > staleHours * HOUR;
  const d1 = now - DAY;
  const d2 = now - 2 * DAY;
  const d30 = now - 30 * DAY;
  const working = tasks.filter((t) => t.status !== 'done');
  const closed = tasks.filter((t) => t.status === 'done');
  const closed30 = closed.filter((t) => inRange(ms(t.closed_at), d30, now));
  const lateBy = (t) => (ms(t.due_at) !== null && ms(t.due_at) < now ? now - ms(t.due_at) : 0);
  const intime = (t) => ms(t.due_at) !== null && ms(t.closed_at) <= ms(t.due_at);
  const closedIn = (from, to) => closed.filter((t) => inRange(ms(t.closed_at), from, to)).length;
  const fullFresh = activeSites.filter((s) => s.current_status === 'overflowing' && !stale(s));

  const kpi = {
    overflowing: fullFresh.length,
    stale_sites: activeSites.filter((s) => !s.current_status || stale(s)).length,
    tasks_open: working.length,
    tasks_overdue: working.filter((t) => lateBy(t) > 0).length,
    closed_24h: { value: closedIn(d1, now), prev: closedIn(d2, d1 - 1) },
    avg_close_hours_30d: avg(
      closed30
        .filter((t) => ms(t.created_at) !== null)
        .map((t) => (ms(t.closed_at) - ms(t.created_at)) / HOUR),
    ),
    on_time_pct_30d: pct(closed30.filter(intime).length, closed30.length),
  };

  const site = new Map(activeSites.map((s) => [s.id, s]));
  const busy = new Set(working.map((t) => t.site_id));
  const hot = [
    ...working
      .filter((t) => lateBy(t) > 0)
      .sort((a, b) => lateBy(b) - lateBy(a) || txt(a.id, b.id))
      .map((t) => ({
        site: site.get(t.site_id).code,
        address: site.get(t.site_id).address,
        overdue_hours: Math.max(1, Math.floor(lateBy(t) / HOUR)),
      })),
    ...fullFresh
      .filter((s) => !busy.has(s.id))
      .sort((a, b) => (ms(a.status_at) ?? now) - (ms(b.status_at) ?? now) || txt(a.id, b.id))
      .map((s) => ({
        site: s.code,
        address: s.address,
        since_hours:
          ms(s.status_at) === null ? 0 : Math.max(0, Math.floor((now - ms(s.status_at)) / HOUR)),
      })),
  ].slice(0, 5);

  const rows = activeSites.map((s) => {
    const mine = tasks.filter((t) => t.site_id === s.id);
    const done = mine.filter((t) => t.status === 'done' && inRange(ms(t.closed_at), d30, now));
    return {
      id: s.id,
      code: s.code,
      address: s.address,
      overflow_reports_30d: reports.filter(
        (r) =>
          r.site_id === s.id && r.status === 'overflowing' && inRange(ms(r.created_at), d30, now),
      ).length,
      tasks_30d: mine.filter((t) => inRange(ms(t.created_at), d30, now)).length,
      overdue_tasks: mine.filter((t) => t.status !== 'done' && lateBy(t) > 0).length,
      on_time_pct: pct(done.filter(intime).length, done.length),
    };
  });
  rows.sort(
    (a, b) =>
      b.overdue_tasks - a.overdue_tasks ||
      b.overflow_reports_30d - a.overflow_reports_30d ||
      txt(a.code, b.code) ||
      txt(a.id, b.id),
  );
  const ranking = rows.slice(0, 10).map(({ id: _id, ...row }) => row);
  return { kpi, hot, sites: ranking };
}

const sum = (rows, field) => rows.reduce((a, r) => a + (r[field] ?? 0), 0);

function compareRating(label, appRows, dbRows, fields) {
  same(`${label} rows`, appRows.length, dbRows.length);
  same(
    `${label} order`,
    appRows.map((r) => r.name ?? r.code),
    dbRows.map((r) => r.name ?? r.code),
  );
  for (const f of fields) same(`${label} total ${f}`, sum(appRows, f), sum(dbRows, f));
  same(`${label} rows in full`, appRows, dbRows);
}

async function main() {
  const now = Date.now();
  console.log(`now ${new Date(now).toISOString()}`);

  console.log('\nvoice-abai');
  const [voiceApp, voiceDb] = await Promise.all([
    readVoiceSituation('voice-abai', now),
    expectedVoice(now),
  ]);
  if (!voiceApp) throw new Error('voice-abai: direction not found by the reader');
  for (const k of Object.keys(voiceDb.kpi)) same(`kpi.${k}`, voiceApp.kpi[k], voiceDb.kpi[k]);
  same('kpi keys', Object.keys(voiceApp.kpi).sort(), Object.keys(voiceDb.kpi).sort());
  same(
    'hot ids (first 5)',
    voiceApp.hot.slice(0, 5).map((h) => h.id),
    voiceDb.hot.map((h) => h.id),
  );
  same('hot rows (first 5)', voiceApp.hot.slice(0, 5), voiceDb.hot);
  compareRating('services', voiceApp.services, voiceDb.services, ['resolved_30d', 'overdue']);
  compareRating('districts', voiceApp.districts, voiceDb.districts, [
    'appeals_30d',
    'open',
    'overdue',
  ]);
  same('is_demo_included', typeof voiceApp.is_demo_included, 'boolean');

  console.log('\nwaste-konaev');
  const [wasteApp, wasteDb] = await Promise.all([
    readWasteSituation('waste-konaev', now),
    expectedWaste(now),
  ]);
  if (!wasteApp) throw new Error('waste-konaev: direction not found by the reader');
  for (const k of Object.keys(wasteDb.kpi)) same(`kpi.${k}`, wasteApp.kpi[k], wasteDb.kpi[k]);
  same('kpi keys', Object.keys(wasteApp.kpi).sort(), Object.keys(wasteDb.kpi).sort());
  same('hot (first 5)', wasteApp.hot.slice(0, 5), wasteDb.hot);
  compareRating('sites', wasteApp.sites, wasteDb.sites, [
    'overflow_reports_30d',
    'tasks_30d',
    'overdue_tasks',
  ]);
  same('is_demo_included', typeof wasteApp.is_demo_included, 'boolean');

  console.log(`\n${checks - mismatches}/${checks} checks match, ${mismatches} mismatch(es).`);
  process.exit(mismatches === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`verify failed: ${error.message}`);
  process.exit(2);
});
