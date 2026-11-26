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
const done = { id: 'd', status: 'resolved', created_at: '2026-11-23T00:00:00Z' };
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
  { id: 'r3', lat: 50.0, lng: 80.0, status: 'resolved', created_at: '3' },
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
    ids(feedItems(records, place)) === ids(notSites(filterByPlace(records, place))),
    `${place?.id ?? 'вся область'}: ${ids(feedItems(records, place))}`,
  );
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
