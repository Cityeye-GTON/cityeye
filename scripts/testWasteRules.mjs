#!/usr/bin/env node
/** Unit tests for lib/waste. Run: node scripts/testWasteRules.mjs */
import {
  describeSiteStatus,
  buildDayRouteUrl,
  buildRouteUrl,
  orderRoute,
  describeTaskDeadline,
  siteLegendKey,
  findNearestSite,
  interpretPhotoCheck,
  matchesSiteSearch,
  isStatusStale,
  sortTasksForWork,
} from '../lib/waste/rules.js';
import { parseCsv, rowsToSites } from '../lib/waste/importRows.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const NOW = Date.parse('2026-11-04T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();

console.log('stale status');
assert(!isStatusStale({ status_at: hoursAgo(23) }, {}, NOW), '23 h is fresh by default');
assert(isStatusStale({ status_at: hoursAgo(25) }, {}, NOW), '25 h is stale by default');
assert(
  !isStatusStale({ status_at: hoursAgo(25) }, { status_stale_hours: 48 }, NOW),
  'threshold comes from settings',
);
assert(!isStatusStale({ status_at: null }, {}, NOW), 'no status is not stale');

console.log('status display');
const fresh = describeSiteStatus(
  { current_status: 'overflowing', status_at: hoursAgo(1) },
  {},
  NOW,
);
assert(fresh.label === 'Переполнена' && !fresh.stale, 'fresh status keeps its colour');
const old = describeSiteStatus({ current_status: 'overflowing', status_at: hoursAgo(30) }, {}, NOW);
assert(
  old.label === 'Переполнена' && old.stale && old.color !== fresh.color,
  'stale status is grey',
);
assert(describeSiteStatus({}, {}, NOW).label === 'Нет данных', 'no status has its own label');

console.log('deadline');
assert(
  describeTaskDeadline({ status: 'open', due_at: hoursAgo(-5) }, NOW).text === 'Осталось 5 ч',
  'time left',
);
assert(
  buildRouteUrl({ lat: 43.1, lng: 77.2 }).includes('rtext=~43.1,77.2'),
  'route leads to the site',
);
const stops = [
  { id: 'a', lat: 43.0, lng: 77.0 },
  { id: 'far', lat: 43.5, lng: 77.5 },
  { id: 'near', lat: 43.01, lng: 77.01 },
  { id: 'nowhere', lat: null, lng: null },
];
assert(
  orderRoute(stops)
    .map((site) => site.id)
    .join() === 'a,near,far',
  'route starts with the first and goes to the nearest next, skipping sites without a place',
);
assert(orderRoute([]).length === 0, 'no sites, no route');
assert(
  orderRoute(Array.from({ length: 15 }, (_, i) => ({ lat: 43 + i / 100, lng: 77 }))).length === 10,
  'a day route stops at ten sites',
);
assert(
  buildDayRouteUrl(orderRoute(stops)) ===
    'https://yandex.ru/maps/?rtext=~43,77~43.01,77.01~43.5,77.5&rtt=auto',
  'route link lists the stops in order from the current place',
);
assert(siteLegendKey({}, {}, NOW) === 'stale', 'no status goes under no fresh data');
assert(
  siteLegendKey({ current_status: 'full', status_at: new Date(NOW).toISOString() }, {}, NOW) ===
    'full',
  'a fresh status keeps its own entry',
);
assert(
  siteLegendKey(
    { current_status: 'full', status_at: new Date(NOW - 1e9).toISOString() },
    {},
    NOW,
  ) === 'stale',
  'an old status goes under no fresh data',
);
const late = describeTaskDeadline({ status: 'needs_review', due_at: hoursAgo(3) }, NOW);
assert(late.overdue && late.text === 'Просрочено на 3 ч', 'overdue');
assert(
  !describeTaskDeadline({ status: 'done', due_at: hoursAgo(3) }, NOW).overdue,
  'closed is never overdue',
);

console.log('nearest site and search');
const spots = [
  { id: 'a', code: 'S-0001', address: 'ул. Абая, 1', lat: 43.98, lng: 77.45 },
  { id: 'b', code: 'S-0002', address: 'ул. Жастар, 2', lat: 43.99, lng: 77.47 },
];
assert(findNearestSite(spots, 43.981, 77.451).id === 'a', 'nearest is found');
assert(findNearestSite(spots, 43.99, 77.469).id === 'b', 'nearest is found again');
assert(findNearestSite([], 43.98, 77.45) === null, 'no sites, no crash');
assert(matchesSiteSearch(spots[0], 'АБАЯ'), 'search ignores case');
assert(matchesSiteSearch(spots[1], 's-0002'), 'search by code');
assert(!matchesSiteSearch(spots[0], 'жастар'), 'no false match');
assert(matchesSiteSearch(spots[0], '  '), 'empty search matches all');
assert(!matchesSiteSearch(undefined, 'x'), 'missing site does not crash');

console.log('task order');
const order = sortTasksForWork([
  { id: 'done-old', status: 'done', due_at: hoursAgo(90), closed_at: hoursAgo(80) },
  { id: 'soon', status: 'open', due_at: hoursAgo(-2) },
  { id: 'done-new', status: 'done', due_at: hoursAgo(60), closed_at: hoursAgo(5) },
  { id: 'late', status: 'needs_review', due_at: hoursAgo(10) },
  { id: 'later', status: 'open', due_at: hoursAgo(-20) },
  { id: 'latest', status: 'open', due_at: hoursAgo(30) },
]).map((task) => task.id);
assert(
  order.join() === 'latest,late,soon,later,done-new,done-old',
  'most overdue first, closed last with the latest on top',
);

console.log('photo check only routes on confident answers');
const check = (same_place, cleaned, confidence) =>
  interpretPhotoCheck({ same_place, cleaned, confidence });
assert(check(true, true, 90) === 'match', 'same place, cleaned, confident');
assert(check(true, true, 50) === 'doubt', 'low confidence is a doubt');
assert(check(false, true, 90) === 'mismatch', 'another place is a mismatch');
assert(check(true, false, 90) === 'mismatch', 'not cleaned is a mismatch');
assert(check(true, false, 40) === 'doubt', 'unsure mismatch is a doubt');
assert(check(undefined, undefined, 90) === 'doubt', 'malformed answer is a doubt');
assert(interpretPhotoCheck(null) === 'unavailable', 'no answer means the check did not run');
assert(check('true', 'true', 99) === 'doubt', 'strings are not accepted as true');

console.log('csv');
assert(parseCsv('a;b\n1;2\n').length === 2, 'semicolon delimiter');
assert(parseCsv('a,b\r\n"x, y",2').at(-1)[0] === 'x, y', 'quoted comma');
assert(parseCsv('a\n"say ""hi"""').at(-1)[0] === 'say "hi"', 'escaped quote');
assert(parseCsv('﻿адрес,lat').at(0)[0] === 'адрес', 'BOM is removed');

console.log('rows to sites');
const good = rowsToSites([
  ['Адрес', 'Широта', 'Долгота', 'Контейнеры'],
  ['ул. Абая 1', '43,86', '77.06', '3'],
  ['ул. Абая 2', 43.87, 77.07, ''],
]);
assert(good.sites.length === 2 && good.errors.length === 0, 'valid rows pass');
assert(good.sites[0].lat === 43.86, 'decimal comma is read');
assert(good.sites[0].container_count === 3, 'containers are read');
assert(!('container_count' in good.sites[1]), 'empty containers stays unset');

const bad = rowsToSites([
  ['address', 'lat', 'lng'],
  ['', '43', '77'],
  ['A', '200', '77'],
  ['B', '43', '77'],
  ['b', '43', '77'],
  ['', '', ''],
]);
assert(bad.sites.length === 1, 'only the valid row is kept');
assert(bad.errors.length === 3, 'each bad row is reported, blank lines are skipped');
assert(bad.errors[0].startsWith('Строка 2'), 'errors point to the file line');
assert(rowsToSites([['name', 'x']]).errors.length === 1, 'missing columns are explained');
assert(rowsToSites([]).sites.length === 0, 'empty table does not crash');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
