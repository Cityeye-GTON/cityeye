#!/usr/bin/env node
/**
 * Checks the LIVE residents' site against the database.
 *
 * For «Голос района» Абай (the whole territory, the towns Семей and Курчатов) and the
 * waste sites of Қонаев (the whole territory and the village), it reads
 * /api/public/stats and the dots of each map layer from /api/public/reports,
 * then counts the same figures straight from the tables with the service key.
 * The expected side is written here again on purpose: it does not reuse
 * computeStats, so a mistake there cannot hide itself.
 *
 * The site remembers its data for 60 s. On a mismatch the check waits 65 s
 * and reads everything once more before it fails.
 *
 * Run: node --env-file=.env.local scripts/verifyPublicStatsLive.mjs
 */
import { createClient } from '@supabase/supabase-js';

const SITE = (process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev').replace(
  /\/$/,
  '',
);
const DAY = 86_400_000;
const PERIOD = 30;
const RETRY_WAIT_MS = 65_000;

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (.env.local).');
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false } });

// ---- helpers, independent of the app's code ----

const ms = (value) => {
  const t = Date.parse(value ?? '');
  return Number.isFinite(t) ? t : null;
};
const round1 = (n) => Math.round(n * 10) / 10;
const avgDays = (rows, closedKey) =>
  rows.length === 0
    ? 0
    : round1(
        rows.reduce((sum, r) => sum + (ms(r[closedKey]) - ms(r.created_at)) / DAY, 0) / rows.length,
      );

// The public map shows a problem's centre on a 0.002° grid.
const snap = (v) => Math.round(Math.round(v / 0.002) * 0.002 * 1e6) / 1e6;

function km(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// The place rule of the spec: a town or a district (a row of voice_districts)
// keeps the records of its district; a village, or a record without a
// district, is a circle around the centre, its size by the map zoom
// (≤12 → 15 km, 13 → 8 km, more → 3 km).
const radiusFor = (zoom) => (zoom <= 12 ? 15 : zoom === 13 ? 8 : 3);
const inCircle = (place) => (row) =>
  row.lat != null &&
  row.lng != null &&
  km(place.lat, place.lng, row.lat, row.lng) <= radiusFor(place.zoom);
const inPlace = (place) => (row) =>
  place.byDistrict && row.district_id ? row.district_id === place.id : inCircle(place)(row);

async function rows(query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function direction(slug) {
  const { data, error } = await db
    .from('directions')
    .select('id,slug,map_lat,map_lng,map_zoom')
    .eq('slug', slug)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function getJson(path) {
  const res = await fetch(`${SITE}${path}`, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return res.json();
}

// ---- expected figures from the tables ----

function periodFigures(list, { isDone, closedKey, now }) {
  const start = now - PERIOD * DAY;
  const prevStart = start - PERIOD * DAY;
  const doneBetween = (from, to) =>
    list.filter(
      (r) =>
        isDone(r) && ms(r[closedKey]) !== null && ms(r[closedKey]) >= from && ms(r[closedKey]) < to,
    );
  const resolved = doneBetween(start, now + 1);
  const prevResolved = doneBetween(prevStart, start);
  const open = list.filter((r) => !isDone(r));
  const openAtStart = list.filter(
    (r) =>
      ms(r.created_at) < start &&
      (!isDone(r) || ms(r[closedKey]) === null || ms(r[closedKey]) >= start),
  );
  const overdueAt = (set, at) =>
    set.filter((r) => ms(r.due_at) !== null && ms(r.due_at) < at).length;
  return {
    resolved: resolved.length,
    in_work: open.length,
    avg_days: avgDays(resolved, closedKey),
    overdue: overdueAt(open, now),
    'prev.resolved': prevResolved.length,
    'prev.in_work': openAtStart.length,
    'prev.avg_days': avgDays(prevResolved, closedKey),
    'prev.overdue': overdueAt(openAtStart, start),
  };
}

async function voiceExpected(slug, placeName, now) {
  const dir = await direction(slug);
  const problems = (
    await rows(() =>
      db
        .from('voice_problems')
        .select('id,status,district_id,center_lat,center_lng,created_at,resolved_at,due_at')
        .eq('direction_id', dir.id)
        .neq('status', 'dismissed')
        .not('center_lat', 'is', null)
        .not('center_lng', 'is', null),
    )
  ).map((p) => ({ ...p, lat: snap(p.center_lat), lng: snap(p.center_lng) }));

  let list = problems;
  let place = null;
  if (placeName) {
    const { data: d, error } = await db
      .from('voice_districts')
      .select('id,name,center_lat,center_lng')
      .eq('direction_id', dir.id)
      .ilike('name', `%${placeName}%`)
      .single();
    if (error) throw new Error(error.message);
    // A town on the map opens at street level (zoom 13); it is a district row.
    place = { id: d.id, lat: d.center_lat, lng: d.center_lng, zoom: 13, byDistrict: true };
    list = problems.filter(inPlace(place));
  }
  const isDone = (r) => r.status === 'resolved';
  const start = now - PERIOD * DAY;
  return {
    place,
    figures: periodFigures(list, { isDone, closedKey: 'resolved_at', now }),
    layers: {
      work: list.filter((r) => !isDone(r)).length,
      resolved: list.filter(
        (r) => isDone(r) && ms(r.resolved_at) !== null && ms(r.resolved_at) >= start,
      ).length,
    },
  };
}

async function wasteExpected(slug, withPlace, now) {
  const dir = await direction(slug);
  const sites = await rows(() =>
    db
      .from('waste_sites')
      .select('id,lat,lng')
      .eq('direction_id', dir.id)
      .eq('is_active', true)
      .not('lat', 'is', null)
      .not('lng', 'is', null),
  );
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const tasks = (
    await rows(() =>
      db
        .from('waste_tasks')
        .select(
          'id,site_id,status,created_at,closed_at,due_at,waste_sites!inner(direction_id,is_active)',
        )
        .eq('waste_sites.direction_id', dir.id)
        .eq('waste_sites.is_active', true),
    )
  )
    .filter((t) => siteById.has(t.site_id))
    .map((t) => ({ ...t, lat: siteById.get(t.site_id).lat, lng: siteById.get(t.site_id).lng }));

  let place = null;
  let taskList = tasks;
  let siteList = sites;
  if (withPlace) {
    // The village is the territory's map centre, never wider than zoom 15.
    place = {
      id: 'center',
      lat: dir.map_lat,
      lng: dir.map_lng,
      zoom: Math.max(dir.map_zoom ?? 0, 15),
    };
    taskList = tasks.filter(inCircle(place));
    siteList = sites.filter(inCircle(place));
  }
  const isDone = (t) => t.status === 'done';
  const open = taskList.filter((t) => !isDone(t));
  const busy = new Set(open.map((t) => `${t.lat},${t.lng}`));
  return {
    place,
    figures: periodFigures(taskList, { isDone, closedKey: 'closed_at', now }),
    layers: {
      sites: siteList.length,
      tasks: open.length,
      // What the map draws with both layers on: a site with an open task is drawn as the task.
      'sites (tasks on)': siteList.filter((s) => !busy.has(`${s.lat},${s.lng}`)).length,
    },
  };
}

// ---- actual figures from the live site ----

function actualFigures(stats) {
  return {
    resolved: stats.resolved,
    in_work: stats.in_work,
    avg_days: stats.avg_days,
    overdue: stats.overdue,
    'prev.resolved': stats.prev?.resolved,
    'prev.in_work': stats.prev?.in_work,
    'prev.avg_days': stats.prev?.avg_days,
    'prev.overdue': stats.prev?.overdue,
  };
}

function liveLayers(page, kind, place, now) {
  const start = now - PERIOD * DAY;
  const keep = place ? inPlace(place) : () => true;
  const items = (page.items ?? []).filter(keep);
  if (kind === 'voice') {
    return {
      work: items.filter((r) => r.status !== 'resolved' && r.status !== 'dismissed').length,
      resolved: items.filter(
        (r) => r.status === 'resolved' && ms(r.closed_at) !== null && ms(r.closed_at) >= start,
      ).length,
    };
  }
  const sites = (page.sites ?? []).filter(keep);
  const open = items.filter((r) => r.status !== 'resolved');
  const busy = new Set(open.map((t) => `${t.lat},${t.lng}`));
  return {
    sites: sites.length,
    tasks: open.length,
    'sites (tasks on)': sites.filter((s) => !busy.has(`${s.lat},${s.lng}`)).length,
  };
}

// ---- the run ----

async function placeIdOf(slug, match) {
  const territories = await getJson('/api/public/places');
  const list = Array.isArray(territories) ? territories : (territories.territories ?? []);
  const t = list.find((x) => x.slug === slug);
  const p = t?.places.find((x) => match(x));
  if (!p) throw new Error(`no place for ${slug} on the live site`);
  return p;
}

async function checkAll() {
  const semey = await placeIdOf('voice-abai', (p) => /Семей/.test(p.name));
  const kurchatov = await placeIdOf('voice-abai', (p) => /Курчатов/.test(p.name));
  const village = await placeIdOf('waste-konaev', (p) => p.id === 'center');
  const cases = [
    { label: 'Абай · вся область', slug: 'voice-abai', kind: 'voice', livePlace: null },
    { label: 'Абай · Семей', slug: 'voice-abai', kind: 'voice', livePlace: semey, name: 'Семей' },
    {
      label: 'Абай · Курчатов',
      slug: 'voice-abai',
      kind: 'voice',
      livePlace: kurchatov,
      name: 'Курчатов',
    },
    { label: 'Қонаев · вся территория', slug: 'waste-konaev', kind: 'waste', livePlace: null },
    { label: `Қонаев · ${village.name}`, slug: 'waste-konaev', kind: 'waste', livePlace: village },
  ];

  const rowsOut = [];
  for (const c of cases) {
    const q = `territory=${c.slug}${c.livePlace ? `&place=${encodeURIComponent(c.livePlace.id)}` : ''}`;
    const [stats, page] = await Promise.all([
      getJson(`/api/public/stats?${q}`),
      getJson(`/api/public/reports?territory=${c.slug}`),
    ]);
    const now = Date.now();
    const exp =
      c.kind === 'voice'
        ? await voiceExpected(c.slug, c.livePlace ? c.name : null, now)
        : await wasteExpected(c.slug, Boolean(c.livePlace), now);
    // The place the site uses must be the same one the tables give.
    if (c.livePlace && exp.place) {
      const same =
        String(c.livePlace.id) === String(exp.place.id) &&
        Math.abs(c.livePlace.lat - exp.place.lat) < 1e-9 &&
        Math.abs(c.livePlace.lng - exp.place.lng) < 1e-9 &&
        c.livePlace.zoom === exp.place.zoom &&
        (c.livePlace.kind === 'city') === Boolean(exp.place.byDistrict);
      rowsOut.push({
        case: c.label,
        figure: 'place (id, centre, zoom)',
        live: same ? 'same' : JSON.stringify(c.livePlace),
        sql: same ? 'same' : JSON.stringify(exp.place),
      });
    }
    const live = actualFigures(stats);
    for (const [k, v] of Object.entries(exp.figures)) {
      rowsOut.push({ case: c.label, figure: k, live: live[k], sql: v });
    }
    const layers = liveLayers(page, c.kind, c.livePlace ? exp.place : null, now);
    for (const [k, v] of Object.entries(exp.layers)) {
      rowsOut.push({ case: c.label, figure: `layer ${k}`, live: layers[k], sql: v });
    }
  }
  return rowsOut.map((r) => ({ ...r, ok: r.live === r.sql ? 'ok' : 'MISMATCH' }));
}

function print(table) {
  const w = [28, 26, 10, 10];
  const line = (a) => a.map((x, i) => String(x).padEnd(w[i] ?? 0)).join(' ');
  console.log(line(['case', 'figure', 'live', 'sql']) + ' result');
  console.log('-'.repeat(84));
  for (const r of table) console.log(line([r.case, r.figure, r.live, r.sql]) + ' ' + r.ok);
}

console.log(`Live site: ${SITE}\n`);
let table = await checkAll();
print(table);
if (table.some((r) => r.ok !== 'ok')) {
  console.log(
    `\nMismatch: the site may still show data remembered up to 60 s ago. Waiting 65 s and checking again…\n`,
  );
  await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
  table = await checkAll();
  print(table);
}
const bad = table.filter((r) => r.ok !== 'ok').length;
console.log(bad ? `\n${bad} mismatch(es)` : `\nall ${table.length} figures match`);
process.exit(bad ? 1 : 0);
