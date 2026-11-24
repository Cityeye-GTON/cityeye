#!/usr/bin/env node
/** Tests for the 30-day public stats. Run: node scripts/testPublicStats.mjs */
import { computeStats, filterByPlace } from '../lib/server/publicStats.js';
import { changeText, figureChange, formatDays } from '../lib/client/statsFormat.js';
import { filterByPlace as sharedFilter } from '../lib/placeFilter.js';
import { voiceReportItem } from '../lib/server/publicReports.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const DAY = 86_400_000;
const now = Date.parse('2026-11-24T12:00:00Z');
const ago = (days) => new Date(now - days * DAY).toISOString();
const ahead = (days) => new Date(now + days * DAY).toISOString();

function item(id, over = {}) {
  return {
    id,
    status: 'new',
    type: 'Дороги',
    district: 'Абай',
    created_at: ago(1),
    closed_at: null,
    due_at: ahead(5),
    completion_image_url: null,
    ...over,
  };
}
const resolved = (id, createdAgo, closedAgo, over = {}) =>
  item(id, { status: 'resolved', created_at: ago(createdAgo), closed_at: ago(closedAgo), ...over });

console.log('stats on fake data');
const items = [
  resolved('r1', 12, 10, { completion_image_url: 'a' }), // 2 days
  resolved('r2', 14, 10, { completion_image_url: 'b' }), // 4 days
  resolved('r3', 16, 10, { completion_image_url: 'c' }), // 6 days
  resolved('old', 50, 40), // closed 40 days ago: previous window
  item('d1', { status: 'dismissed', created_at: ago(5), closed_at: ago(2) }),
  item('o1', { status: 'in_progress', due_at: ago(1) }),
  item('o2', { due_at: ahead(3) }),
];
const s = computeStats(items, { now });
assert(s.period_days === 30, 'period_days 30');
assert(s.resolved === 3, `resolved 3 (${s.resolved})`);
assert(s.avg_days === 4, `avg_days 4.0 (${s.avg_days})`);
assert(s.in_work === 2, `in_work 2, dismissed not counted (${s.in_work})`);
assert(s.overdue === 1, `overdue 1 (${s.overdue})`);
assert(s.prev.resolved === 1, `prev.resolved 1 (${s.prev.resolved})`);
assert(s.prev.avg_days === 10, `prev.avg_days 10 (${s.prev.avg_days})`);

console.log('null dates');
const nd = computeStats(
  [
    item('n1', { due_at: null }), // open, no due date: not overdue
    resolved('n2', 5, 3, { completion_image_url: 'x', created_at: null }), // no start: skipped
    resolved('n3', 6, 2, { completion_image_url: 'y' }), // 4 days
  ],
  { now },
);
assert(nd.overdue === 0, `null due_at is not overdue (${nd.overdue})`);
assert(nd.avg_days === 4, `avg_days skips null created_at (${nd.avg_days})`);
assert(
  nd.recent_resolved.every((r) => r.id !== 'n2'),
  'recent_resolved skips null created_at',
);

console.log('previous period open items');
const p = computeStats(
  [
    item('a', { created_at: ago(45), due_at: ago(35) }), // open then and now, overdue then
    item('b', { created_at: ago(45), due_at: ahead(1) }), // open then, not overdue
    resolved('c', 45, 10, { due_at: ago(35) }), // open at start, closed inside the period
    resolved('e', 45, 40), // closed before the start: not open
    item('f', { created_at: ago(5) }), // created inside the period: not open at start
  ],
  { now },
);
assert(p.prev.in_work === 3, `prev.in_work 3 (${p.prev.in_work})`);
assert(p.prev.overdue === 2, `prev.overdue 2 (${p.prev.overdue})`);

console.log('empty list and odd data');
const e = computeStats([], { now });
assert(
  e.resolved === 0 && e.in_work === 0 && e.overdue === 0 && e.avg_days === 0,
  'all zeros, avg_days 0',
);
assert(e.prev.avg_days === 0 && e.recent_resolved.length === 0, 'prev zero, no recent');
const odd = computeStats([item('x', { status: 'resolved', closed_at: null })], { now });
assert(
  Number.isFinite(odd.avg_days) && odd.resolved === 0,
  'resolved without close time is skipped',
);

console.log('recent_resolved');
const many = Array.from({ length: 6 }, (_, i) =>
  resolved(`m${i}`, 20, 10 - i, { completion_image_url: `p${i}` }),
);
many.push(resolved('nophoto', 20, 0.5));
const m = computeStats(many, { now });
assert(m.recent_resolved.length === 4, 'at most 4');
assert(
  m.recent_resolved.every((r) => r.photo_after),
  'only with photo',
);
assert(m.recent_resolved[0].id === 'm5', 'newest first');
assert(
  m.recent_resolved[0].days === 15 && m.recent_resolved[0].topic === 'Дороги',
  'days and topic',
);

console.log('privacy');
const banned = /^(body|address|description|user_name|chat_id)$/;
const keys = (o) =>
  Object.entries(o).flatMap(([k, v]) => [
    k,
    ...(Array.isArray(v) ? v.flatMap((x) => keys(x)) : v && typeof v === 'object' ? keys(v) : []),
  ]);
const leaky = computeStats(
  many.map((x) => ({
    ...x,
    body: 'b',
    address: 'a',
    description: 'd',
    user_name: 'u',
    chat_id: 1,
  })),
  { now },
);
assert(!keys(leaky).some((k) => banned.test(k)), 'no personal keys in the answer');

console.log('place filter');
const place = (over) => ({ id: 'p', kind: 'district', lat: 50, lng: 70, zoom: 12, ...over });
const at = (id, lat, lng, over = {}) => item(id, { lat, lng, ...over });
const pts = [
  at('near', 50.01, 70.01, { district_id: 'p', district: 'Абай' }),
  at('far', 51.5, 71.5, { district_id: 'other' }),
  at('nodistrict', 50.02, 70.0),
];
const ids = (list) =>
  list
    .map((x) => x.id)
    .sort()
    .join(',');
assert(
  ids(filterByPlace(pts, place({}))) === 'near,nodistrict',
  'district place: by district, falls back to distance when none',
);
assert(
  ids(filterByPlace(pts, place({ kind: 'city' }))) === 'near,nodistrict',
  'city: by distance 15 km at zoom 12',
);
assert(
  ids(filterByPlace(pts, place({ kind: 'city', zoom: 13 }))) === 'near,nodistrict',
  'zoom 13: 8 km',
);
assert(
  ids(filterByPlace(pts, place({ kind: 'village', zoom: 15, lat: 50.0, lng: 70.0 }))) ===
    'near,nodistrict',
  'zoom 15: 3 km',
);
assert(
  ids(filterByPlace(pts, place({ kind: 'village', zoom: 15, lat: 50.3 }))) === '',
  'zoom 15: too far is out',
);
assert(ids(filterByPlace(pts, null)) === 'far,near,nodistrict', 'unknown place: whole territory');

console.log('formatting');
assert(formatDays(4) === '4,0 дн.', '4 → «4,0 дн.»');
assert(formatDays(2.35) === '2,4 дн.' || formatDays(2.35) === '2,3 дн.', 'one decimal');
assert(formatDays(null) === '0,0 дн.', 'nothing → 0,0');
assert(changeText(12, 0) === null, 'previous 0 → no comparison');
assert(changeText(11, 10) === '↑ 10%', 'up');
assert(changeText(88, 100) === '↓ 12%', 'down');
assert(changeText(5, 5) === 'без изменений', 'same');
const noneNow = { resolved: 0, avg_days: 0, prev: { resolved: 3, avg_days: 2 } };
assert(figureChange(noneNow, 'avg_days') === null, 'average: nothing solved now → no «↓ 100%»');
const nonePrev = { resolved: 2, avg_days: 4, prev: { resolved: 0, avg_days: 0 } };
assert(figureChange(nonePrev, 'avg_days') === null, 'average: nothing solved before → none');
const both = { resolved: 2, avg_days: 3, prev: { resolved: 4, avg_days: 6 } };
assert(figureChange(both, 'avg_days') === '↓ 50%', 'average compared when both solved');
assert(figureChange(noneNow, 'resolved') === '↓ 100%', 'solved still compared');

console.log('shared place filter');
assert(sharedFilter === filterByPlace, 'server re-exports the same function the map uses');
const town = { id: 'c', kind: 'city', lat: 50.41, lng: 80.23, zoom: 13 };
const district = { id: 'd1', kind: 'district', lat: 48.9, lng: 79.2, zoom: 12 };
const recs = [
  { id: 1, lat: 50.42, lng: 80.24, district_id: 'c' },
  { id: 2, lat: 48.9, lng: 79.2, district_id: 'd1' },
  { id: 3, lat: 50.0, lng: 80.0 },
  { id: 4, lat: 48.91, lng: 79.21 },
];
const idList = (list) => list.map((r) => r.id).join(',');
assert(idList(sharedFilter(recs, town)) === '1', 'town: by distance');
assert(idList(sharedFilter(recs, district)) === '2,4', 'district: by district id, else distance');
assert(sharedFilter(recs, null) === recs, 'no place: everything');

console.log('staff text in public items');
const problem = (over) => ({
  id: 'p1',
  lat: 50.4,
  lng: 80.2,
  appeal_count: 3,
  status: 'open',
  due_at: ahead(3),
  created_at: ago(2),
  resolution_note: null,
  updates: [{ note: 'Внутренняя заметка: позвонить подрядчику', created_at: ago(1) }],
  ...over,
});
const names = { topic: 'Дороги', service: 'ЖКХ', district: 'Семей' };
const openItem = voiceReportItem(problem(), names);
assert(!JSON.stringify(openItem).includes('Внутренняя заметка'), 'progress notes stay internal');
assert(
  openItem.description === 'Обращений жителей: 3. Ответственный: ЖКХ.',
  'open: counts and service only',
);
const doneItem = voiceReportItem(
  problem({ status: 'resolved', resolved_at: ago(1), resolution_note: 'Яма заделана.' }),
  names,
);
assert(doneItem.description.endsWith('Яма заделана.'), 'resolved: the official note is kept');
assert(!JSON.stringify(doneItem).includes('Внутренняя заметка'), 'resolved: no progress notes');
assert(!('updates' in doneItem), 'no updates field');

if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
