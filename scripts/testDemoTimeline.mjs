#!/usr/bin/env node
/** Unit tests for lib/demo/timeline.js. Run: node scripts/testDemoTimeline.mjs */
import { buildDemoTimeline } from '../lib/demo/timeline.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-29T09:30:00Z');
const t = (iso) => Date.parse(iso);

const timeline = buildDemoTimeline(NOW);
const { waste, voice } = timeline;

console.log('same moment, same data');
assert(
  JSON.stringify(buildDemoTimeline(NOW)) === JSON.stringify(timeline),
  'two calls with the same now give the same timeline',
);
const later = buildDemoTimeline(NOW + DAY);
assert(
  t(later.waste.reports.at(-1).created_at) > t(waste.reports.at(-1).created_at),
  'a later now moves the timeline forward',
);

const everyTime = [
  ...waste.reports.map((r) => r.created_at),
  ...waste.tasks.flatMap((task) => [task.created_at, task.closed_at, task.after_photo_at]),
  ...waste.tasks.flatMap((task) => task.events.map((e) => e.at)),
  ...voice.problems.flatMap((p) => [p.created_at, p.resolved_at, p.in_progress_at]),
  ...voice.problems.flatMap((p) => p.appeals.map((a) => a.created_at)),
  ...voice.appeals.map((a) => a.created_at),
].filter(Boolean);
assert(
  everyTime.every((at) => t(at) <= NOW),
  'nothing happens after now',
);

console.log('Қонаев: sites');
assert(waste.sites.length === 50, '50 sites');
assert(
  waste.sites.every((site, i) => site.code === `S-${String(i + 1).padStart(4, '0')}`),
  'codes S-0001..S-0050 in order',
);
assert(
  waste.sites.every((s) => s.lat > 43.97 && s.lat < 43.99 && s.lng > 77.45 && s.lng < 77.48),
  'every site stands in Shengeldy',
);

const lastMark = new Map();
for (const report of waste.reports) {
  const seen = lastMark.get(report.siteIndex);
  if (!seen || t(report.created_at) >= t(seen.created_at)) lastMark.set(report.siteIndex, report);
}
assert(lastMark.size === 50, 'every site has a mark');
assert(
  [...lastMark.values()].every((r) => NOW - t(r.created_at) < 12 * HOUR),
  'the last mark of every site is under 12 h old',
);
assert(
  waste.siteStates.length === 50 &&
    waste.siteStates.every((state) => {
      const mark = lastMark.get(state.siteIndex);
      return state.status === mark.status && state.status_at === mark.created_at;
    }),
  'site states are the last marks',
);
const overflowing = [...lastMark.values()].filter((r) => r.status === 'overflowing');
assert(
  overflowing.length >= 3 && overflowing.length <= 4,
  `3–4 fresh overflowing (${overflowing.length})`,
);

console.log('Қонаев: tasks');
const active = waste.tasks.filter((task) => task.status !== 'done');
const overdue = active.filter((task) => t(task.due_at) < NOW);
const dueSoon = active.filter((task) => t(task.due_at) >= NOW && t(task.due_at) - NOW <= 6 * HOUR);
assert(overdue.length >= 1, `at least one overdue task (${overdue.length})`);
assert(dueSoon.length >= 1 && dueSoon.length <= 2, `1–2 tasks close to due (${dueSoon.length})`);
assert(
  overflowing.every((r) => active.some((task) => task.siteIndex === r.siteIndex)),
  'every overflowing site has a task in work',
);
assert(
  active.filter((task) => task.status === 'needs_review').length === 1,
  'one task waits for an employee',
);
const closedDay = waste.tasks.filter(
  (task) => task.status === 'done' && NOW - t(task.closed_at) <= DAY && task.after_photo,
);
assert(closedDay.length >= 5, `5+ closed in the last 24 h with a photo (${closedDay.length})`);
const doneTasks = waste.tasks.filter((task) => task.status === 'done');
assert(
  doneTasks.every(
    (task) =>
      t(task.created_at) < t(task.after_photo_at) &&
      t(task.after_photo_at) <= t(task.closed_at) &&
      t(task.closed_at) - t(task.created_at) >= HOUR,
  ),
  'done tasks: created, then photo, then closed, at least an hour of work',
);
assert(
  waste.tasks.every((task) => t(task.due_at) - t(task.created_at) === DAY),
  'every task has the 24 h carrier deadline',
);
assert(
  doneTasks.some((task) => t(task.created_at) < NOW - 20 * DAY),
  'a month of history behind the day',
);
assert(
  waste.tasks.filter((task) => task.via === 'rule').every((task) => task.status !== 'done'),
  'tasks in work come from the real overflow rule',
);

console.log('Абай: appeals');
const allAppeals = [...voice.appeals, ...voice.problems.flatMap((p) => p.appeals)];
const appealsIn = (from, to) =>
  allAppeals.filter((a) => t(a.created_at) >= from && t(a.created_at) < to).length;
const week = appealsIn(NOW - 7 * DAY, NOW + 1);
const prevWeek = appealsIn(NOW - 14 * DAY, NOW - 7 * DAY);
assert(week >= 10, `appeals in the last 7 days (${week})`);
assert(prevWeek >= 10, `appeals in the 7 days before (${prevWeek})`);
assert(
  voice.appeals.every((a) => Number.isInteger(a.districtSlot) && a.body && a.topic),
  'scattered appeals carry a district slot, a text and a topic',
);

console.log('Абай: problems');
const resolved = voice.problems.filter((p) => p.status === 'resolved');
const open = voice.problems.filter((p) => p.status === 'open');
assert(resolved.length >= 2 && resolved.length <= 3, `2–3 resolved (${resolved.length})`);
assert(
  resolved.every((p) => {
    const days = (t(p.resolved_at) - t(p.created_at)) / DAY;
    return days >= 2 && days <= 9;
  }),
  'each resolved in 2–9 days',
);
assert(
  resolved.every((p) => p.after_photo && p.note),
  'each resolved has a photo «после» and a note',
);
assert(
  resolved.filter((p) => NOW - t(p.resolved_at) <= 7 * DAY).length >= 1,
  'something resolved in the last 7 days',
);
assert(
  resolved.every((p) => p.appeals.every((a) => t(a.created_at) <= t(p.resolved_at))),
  'no appeal joins a problem after it is resolved',
);
assert(open.filter((p) => t(p.due_at) < NOW).length === 1, 'exactly one overdue');
assert(
  open.some((p) => t(p.due_at) >= NOW && p.appeals.length >= 5),
  'one systemic in work, on time, with 5+ appeals',
);
assert(
  voice.problems.every((p) => {
    const times = p.appeals.map((a) => t(a.created_at)).sort((a, b) => a - b);
    return p.appeals.length >= 5 && times[4] === t(p.created_at);
  }),
  'every problem is born with its fifth appeal',
);
assert(
  voice.problems.every((p) => p.topic && p.place && Number.isFinite(p.lat)),
  'every problem has a topic and a place',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
