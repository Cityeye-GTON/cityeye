#!/usr/bin/env node
/**
 * Checks the LIVE residents' site: the feed lists the same problems as the map.
 *
 * It reads /api/public/reports and /api/public/places, then computes the feed
 * ids (lib/client/feed.js) and the map ids (lib/client/mapLayers.js, every
 * layer on) with the same shared modules the pages use, for Абай «Вся область»,
 * Семей and Қонаев/Шенгельды. Voice: feed ids == map work + resolved ids, and
 * == every problem not resolved or resolved within 30 days. Waste: feed ==
 * open tasks + tasks closed within 30 days. Both expectations are written here
 * again, not through the shared modules. Every case must be non-empty. Exits
 * non-zero on any mismatch.
 *
 * Run: npm run verify:feed-live   (PUBLIC_URL overrides the site)
 */
import { filterByPlace } from '../lib/placeFilter.js';
import { feedItems } from '../lib/client/feed.js';
import { splitByLayer } from '../lib/client/mapLayers.js';

const SITE = (process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev').replace(
  /\/$/,
  '',
);
const DAY = 86_400_000;

async function getJson(path) {
  const res = await fetch(`${SITE}${path}`, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
}

const sorted = (ids) => [...ids].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

const places = (await getJson('/api/public/places')).territories;
const placeOf = (slug, match) => {
  const place = places.find((t) => t.slug === slug)?.places.find(match);
  if (!place) throw new Error(`no place for ${slug}`);
  return place;
};

const now = Date.now();
const rows = [];
let failed = 0;

/** Not closed, or closed within the last 30 days. */
function openOrRecent(r) {
  if (r.status !== 'resolved') return true;
  const t = Date.parse(r.closed_at ?? '');
  return Number.isFinite(t) && now - t <= 30 * DAY;
}

function record(label, feed, map, expectLabel, expectIds) {
  const ok = feed.length > 0 && same(feed, map) && (expectIds === null || same(feed, expectIds));
  if (feed.length === 0) console.error(`${label}: the feed is empty, nothing was checked`);
  if (!ok) failed += 1;
  rows.push({
    case: label,
    feed: feed.length,
    map: map.length,
    [expectLabel]: expectIds?.length ?? '-',
    ok: ok ? 'ok' : 'MISMATCH',
  });
  if (!ok) {
    const miss = (a, b) => a.filter((id) => !b.includes(id));
    console.error(`${label}: feed-not-map`, miss(feed, map), 'map-not-feed', miss(map, feed));
    if (expectIds)
      console.error(
        `${label}: feed-not-expected`,
        miss(feed, expectIds),
        'expected-not-feed',
        miss(expectIds, feed),
      );
  }
}

// ---- voice (Абай) ----
const voice = (await getJson('/api/public/reports?territory=voice-abai')).items;
const semey = placeOf('voice-abai', (p) => /Семей/.test(p.name));
for (const [label, place] of [
  ['Абай · Вся область', null],
  ['Абай · Семей', semey],
]) {
  const feed = feedItems(voice, place, 'all', now).map((r) => r.id);
  const split = splitByLayer(filterByPlace(voice, place), 'voice', now);
  const map = [...split.work, ...split.resolved].map((r) => r.id);
  const expected = filterByPlace(voice, place)
    .filter(openOrRecent)
    .map((r) => r.id);
  record(label, feed, map, 'open+closed30d', expected);
}

// ---- waste (Қонаев / Шенгельды) ----
const waste = (await getJson('/api/public/reports?territory=waste-konaev')).items;
const village = placeOf('waste-konaev', (p) => p.id === 'center');
const wasteCases = [
  ['Қонаев · Шенгельды', village],
  ['Қонаев · вся территория', null],
];
for (const [label, place] of wasteCases) {
  const feed = feedItems(waste, place, 'all', now).map((r) => r.id);
  const tasks = filterByPlace(waste, place).filter((r) => r.source !== 'waste_site');
  const open = tasks.filter((r) => r.status !== 'resolved').map((r) => r.id);
  const closed = tasks.filter((r) => r.status === 'resolved' && openOrRecent(r)).map((r) => r.id);
  const mapTasks = splitByLayer(filterByPlace(waste, place), 'waste', now).tasks.map((r) => r.id);
  // The map's task dots are exactly the open tasks; the feed adds the recently closed ones.
  const mapOk = same(mapTasks, open);
  if (!mapOk) {
    failed += 1;
    console.error(`${label}: map task dots differ from open tasks`);
  }
  record(label, feed, [...mapTasks, ...closed], 'open+closed30d', [...open, ...closed]);
}

console.table(rows);
if (failed) {
  console.error(`${failed} mismatch(es)`);
  process.exit(1);
}
console.log('feed matches the map on the live site');
