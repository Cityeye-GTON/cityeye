#!/usr/bin/env node
/**
 * The residents' feed shows only real data: no made-up likes, comments or
 * counts, no hackathon words; and for a place it keeps the same records as the
 * map (the shared lib/placeFilter). Run: node scripts/testFeedHonest.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { filterByPlace } from '../lib/placeFilter.js';
import { FEED_FILTERS, feedItems, matchesFeedFilter, supportable } from '../lib/client/feed.js';
import { inPublicWindow, splitByLayer } from '../lib/client/mapLayers.js';

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const root = new URL('..', import.meta.url);
const FILES = [
  'components/tabs/FeedTab.jsx',
  'components/app/FeedPageClient.jsx',
  'components/app/SupportButton.jsx',
  'lib/client/feed.js',
  'lib/client/supporter.js',
];
const FORBIDDEN = [
  'кейс',
  'Кейс',
  'Совместн',
  'совместн',
  'Math.random',
  'hashCount',
  'readFeedLikes',
  'readFeedComments',
  'feedSocial',
  'NEWS_POSTS',
  'MOCK_REPORTS',
];

console.log('feed code');
for (const file of FILES) {
  let text = '';
  try {
    text = readFileSync(fileURLToPath(new URL(file, root)), 'utf8');
  } catch {
    assert(false, `${file} exists`);
    continue;
  }
  const found = FORBIDDEN.filter((word) => text.includes(word));
  assert(found.length === 0, `${file}: ${found.length ? found.join(', ') : 'clean'}`);
}

console.log('filters');
assert(
  FEED_FILTERS.map((f) => f.label).join(' · ') === 'Все · В работе · Решено · Просрочено',
  'Все · В работе · Решено · Просрочено',
);
const open = { id: 'a', status: 'new', created_at: '2026-11-20T00:00:00Z' };
const work = { id: 'b', status: 'in_progress', created_at: '2026-11-22T00:00:00Z' };
const late = { id: 'c', status: 'in_progress', overdue: true, created_at: '2026-11-21T00:00:00Z' };
const done = { id: 'd', status: 'resolved', created_at: '2026-11-23T00:00:00Z', closed_at: ago(1) };
assert(matchesFeedFilter(open, 'work') && matchesFeedFilter(late, 'work'), 'open ones are in work');
assert(!matchesFeedFilter(done, 'work'), 'resolved is not in work');
assert(matchesFeedFilter(done, 'resolved') && !matchesFeedFilter(work, 'resolved'), 'resolved');
assert(matchesFeedFilter(late, 'overdue') && !matchesFeedFilter(work, 'overdue'), 'overdue');
assert(!matchesFeedFilter({ ...done, overdue: true }, 'overdue'), 'resolved is never overdue');
assert(
  feedItems([open, work, late, done], null)
    .map((r) => r.id)
    .join() === 'd,b,c,a',
  'newest first',
);

console.log('same records as the map');
const semey = { id: 'd-semey', kind: 'city', lat: 50.41, lng: 80.25, zoom: 12 };
const village = { id: 'v', kind: 'village', lat: 50.0, lng: 80.0, zoom: 14 };
const records = [
  { id: 'r1', district_id: 'd-semey', lat: 50.4, lng: 80.2, status: 'new', created_at: '1' },
  { id: 'r2', district_id: 'd-other', lat: 50.41, lng: 80.25, status: 'new', created_at: '2' },
  { id: 'r3', lat: 50.0, lng: 80.0, status: 'resolved', created_at: '3', closed_at: ago(2) },
  { id: 'r5', lat: 50.0, lng: 80.0, status: 'resolved', created_at: '6', closed_at: ago(45) },
  { id: 'r4', lat: 50.001, lng: 80.001, status: 'new', created_at: '4' },
  { id: 'site-1', source: 'waste_site', lat: 50.0, lng: 80.0, created_at: '5' },
];
const ids = (list) =>
  list
    .map((r) => r.id)
    .sort()
    .join();
const notSites = (list) => list.filter((r) => r.source !== 'waste_site');
for (const place of [semey, village, null]) {
  assert(
    ids(feedItems(records, place)) ===
      ids(notSites(filterByPlace(records, place)).filter((r) => inPublicWindow(r))),
    `${place?.id ?? 'вся область'}: ${ids(feedItems(records, place))}`,
  );
}

console.log('voice: feed = map with every layer on');
{
  const voice = [
    { id: 'v-open', source: 'district_voice', status: 'new', lat: 50, lng: 80, created_at: ago(3) },
    {
      id: 'v-late',
      source: 'district_voice',
      status: 'in_progress',
      overdue: true,
      lat: 50,
      lng: 80,
      created_at: ago(20),
    },
    {
      id: 'v-done',
      source: 'district_voice',
      status: 'resolved',
      lat: 50,
      lng: 80,
      created_at: ago(20),
      closed_at: ago(5),
    },
    {
      id: 'v-old',
      source: 'district_voice',
      status: 'resolved',
      lat: 50,
      lng: 80,
      created_at: ago(80),
      closed_at: ago(40),
    },
  ];
  const split = splitByLayer(voice, 'voice', Date.now(), new Set(['work', 'resolved', 'heat']));
  const mapIds = ids([...split.work, ...split.resolved]);
  const feedIds = ids(feedItems(voice, null));
  assert(feedIds === mapIds, `same ids: ${feedIds}`);
  assert(
    !feedIds.includes('v-old') && !mapIds.includes('v-old'),
    'resolved 40 days ago: in neither',
  );
}

console.log('waste: open + resolved within 30 days');
{
  const waste = [
    {
      id: 'w-open',
      source: 'waste_sites',
      status: 'in_progress',
      lat: 43,
      lng: 77,
      created_at: ago(1),
    },
    {
      id: 'w-10',
      source: 'waste_sites',
      status: 'resolved',
      lat: 43,
      lng: 77,
      created_at: ago(11),
      closed_at: ago(10),
    },
    {
      id: 'w-40',
      source: 'waste_sites',
      status: 'resolved',
      lat: 43,
      lng: 77,
      created_at: ago(41),
      closed_at: ago(40),
    },
    { id: 'site-9', source: 'waste_site', lat: 43, lng: 77 },
  ];
  const feedIds = ids(feedItems(waste, null));
  assert(feedIds === 'w-10,w-open', `feed: ${feedIds}`);
  const split = splitByLayer(waste, 'waste', Date.now(), new Set(['sites', 'tasks']));
  assert(ids(split.tasks) === 'w-open', 'map tasks: the open one');
}

console.log('support');
assert(supportable({ source: 'district_voice', problem_id: 'x', status: 'new' }), 'voice: yes');
assert(!supportable({ source: 'waste_sites', status: 'new' }), 'waste: no');
assert(!supportable({ source: 'district_voice', status: 'new' }), 'no problem id: no');

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll passed');
