#!/usr/bin/env node
/** Unit tests for lib/waste/summary.js. Run: node scripts/testWasteSummary.mjs */
import {
  buildSummarySheets,
  buildWasteSummary,
  formatKpiValue,
  kpiVerdict,
} from '../lib/waste/summary.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const NOW = Date.parse('2026-11-05T12:00:00Z');
const ago = (h) => new Date(NOW - h * 3_600_000).toISOString();
const site = (id, statusHoursAgo) => ({
  id,
  code: `S-${id}`,
  address: `Адрес ${id}`,
  status_at: statusHoursAgo === null ? null : ago(statusHoursAgo),
});
const kpi = (summary, id) => summary.kpis.find((item) => item.id === id);
const run = (fields) =>
  buildWasteSummary({ sites: [], tasks: [], reports: [], settings: {}, now: NOW, ...fields });

console.log('empty direction');
const empty = run();
assert(
  empty.kpis.every((item) => item.value === null && item.met === null),
  'no data, not zeros',
);
assert(
  formatKpiValue(empty.kpis[0]) === 'Нет данных' && kpiVerdict(empty.kpis[0]) === 'Нет данных',
  'says so',
);
assert(
  empty.weekdays.length === 7 && empty.weekdays.every((day) => day.count === 0),
  'all weekdays present',
);

console.log('fresh status share');
const fresh = run({ sites: [site('a', 1), site('b', 23), site('c', 25), site('d', null)] });
assert(kpi(fresh, 'fresh').value === 50, '2 of 4; stale and never-reported sites count against');
assert(kpi(fresh, 'fresh').met === false, 'below target');
assert(
  kpi(run({ sites: [site('a', 25)], settings: { status_stale_hours: 48 } }), 'fresh').value === 100,
  'threshold comes from settings',
);
assert(kpi(run({ sites: [site('a', 1)] }), 'fresh').met === true, 'meets target');

console.log('carrier reaction');
const task = (createdH, afterH, dueH = createdH - 24) => ({
  id: `${createdH}`,
  site_id: 'a',
  created_at: ago(createdH),
  after_photo_at: afterH === null ? null : ago(afterH),
  due_at: ago(dueH),
});
const reaction = run({ tasks: [task(30, 20), task(40, 10), task(5, null)] });
assert(kpi(reaction, 'reaction').value === 20, 'average of 10 h and 30 h; unanswered excluded');
assert(kpi(reaction, 'reaction').met === true, '20 h is within target');
assert(kpi(run({ tasks: [task(50, 20)] }), 'reaction').met === false, '30 h is over target');
assert(
  kpi(run({ tasks: [task(5, null)] }), 'reaction').value === null,
  'no answers yet is no data',
);

console.log('after photo share');
const after = run({ tasks: [task(50, 40), task(60, 30), task(70, null), task(5, null)] });
assert(
  kpi(after, 'afterPhoto').value === 67,
  'overdue task lowers it; task still in time does not',
);
assert(
  kpi(run({ tasks: [task(5, null)] }), 'afterPhoto').value === null,
  'nothing due yet is no data',
);
assert(kpi(run({ tasks: [task(50, 40)] }), 'afterPhoto').met === true, '100% meets target');

console.log('weekdays use local time');
// 2026-11-01 is a Sunday. 20:00 UTC is already Monday 01:00 in Almaty (UTC+5).
const late = { site_id: 'a', status: 'overflowing', created_at: '2026-11-01T20:00:00Z' };
const byDay = (summary) => Object.fromEntries(summary.weekdays.map((day) => [day.id, day.count]));
assert(byDay(run({ reports: [late] })).Mon === 1, 'counted on the local day');
assert(
  byDay(run({ reports: [late], settings: { time_zone: 'UTC' } })).Sun === 1,
  'time zone comes from settings',
);
assert(
  byDay(run({ reports: [{ ...late, status: 'full' }] })).Mon === 0,
  'only overflowing reports count',
);

console.log('sites');
const reports = [
  { site_id: 'a', status: 'overflowing', created_at: ago(1) },
  { site_id: 'a', status: 'overflowing', created_at: ago(2) },
  { site_id: 'a', status: 'full', created_at: ago(3) },
  { site_id: 'a', status: 'clean', created_at: ago(4) },
  { site_id: 'b', status: 'overflowing', created_at: ago(5) },
  { site_id: 'gone', status: 'overflowing', created_at: ago(6) },
];
const bySite = run({
  sites: [site('b', 1), site('a', 1), site('quiet', 1)],
  reports,
  tasks: [task(5, null)],
});
assert(bySite.sites[0].id === 'a', 'most overflows first');
assert(
  bySite.sites[0].overflows === 2 && bySite.sites[0].repeats === 2,
  'counts overflows and repeats',
);
assert(bySite.sites[0].tasks === 1, 'counts tasks');
assert(bySite.sites[1].repeats === 0, 'one report is not a repeat');
assert(!bySite.sites.some((row) => row.id === 'quiet'), 'quiet sites are left out');
assert(!bySite.sites.some((row) => row.id === 'gone'), 'inactive sites are left out');

console.log('export');
const sheets = buildSummarySheets(bySite, { periodDays: 30, directionName: 'Тест' });
assert(
  sheets.map((item) => item.sheet).join() === 'Показатели,По дням недели,По площадкам',
  'three sheets',
);
assert(sheets[1].data.length === 8, 'header and seven days');
assert(sheets[2].data.length === 3, 'header and two sites');

console.log('\nper day');
{
  const s = buildWasteSummary({
    sites: [],
    tasks: [
      { site_id: 'a', created_at: ago(30), due_at: ago(20), after_photo_at: ago(2) },
      { site_id: 'a', created_at: ago(30), due_at: ago(20), after_photo_at: null },
    ],
    reports: [
      { site_id: 'a', status: 'overflowing', created_at: ago(1) },
      { site_id: 'a', status: 'full', created_at: ago(1) },
      { site_id: 'a', status: 'overflowing', created_at: ago(24 * 40) },
    ],
    settings: {},
    now: NOW,
    days: 7,
  });
  assert(s.daily.length === 7, 'one row per day');
  assert(s.daily.at(-1).date === '2026-11-05', 'last row is today, local time');
  assert(s.daily.reduce((n, d) => n + d.overflows, 0) === 1, 'only overflows in the period');
  assert(s.daily.reduce((n, d) => n + d.closed, 0) === 1, 'finished tasks counted by photo day');
}

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
