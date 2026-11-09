#!/usr/bin/env node
/** Tests for carrier and service ratings. Run: node scripts/testRatings.mjs */
import { rateCarriers, rateServices } from '../lib/waste/ratings.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const NOW = Date.parse('2026-11-10T12:00:00Z');
const at = (hours) => new Date(NOW + hours * 3_600_000).toISOString();

const tasks = [
  {
    assignee_id: 'a',
    status: 'done',
    created_at: at(-30),
    due_at: at(-6),
    after_photo_at: at(-10),
  },
  {
    assignee_id: 'a',
    status: 'done',
    created_at: at(-30),
    due_at: at(-20),
    after_photo_at: at(-10),
  },
  { assignee_id: 'b', status: 'done', created_at: at(-12), due_at: at(10), after_photo_at: at(-8) },
  { assignee_id: 'b', status: 'open', created_at: at(-30), due_at: at(-2) },
  { assignee_id: null, status: 'open', created_at: at(-1), due_at: at(20) },
];
const carriers = rateCarriers(tasks, [{ id: 'a', name: 'ТОО А' }], NOW);
assert(carriers.length === 2, 'tasks without an assignee are left out');
assert(carriers[0].id === 'b' && carriers[0].onTimePercent === 100, 'best record first');
const a = carriers.find((row) => row.id === 'a');
assert(a.onTimePercent === 50 && a.averageHours === 20, 'share on time and average hours');
assert(
  a.name === 'ТОО А' && carriers.find((row) => row.id === 'b').name === null,
  'names when known',
);
assert(carriers.find((row) => row.id === 'b').overdue === 1, 'counts overdue open tasks');

const services = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
const problems = [
  { service_id: 's1', status: 'resolved', due_at: at(-5), resolved_at: at(-10) },
  { service_id: 's1', status: 'open', due_at: at(-1) },
  { service_id: 's2', status: 'resolved', due_at: at(-5), resolved_at: at(-1) },
];
const rated = rateServices(problems, services, NOW);
assert(rated.length === 2, 'services without problems are left out');
assert(rated[0].id === 's2', 'fewest overdue first');
assert(
  rated.find((row) => row.id === 's1').onTimePercent === 100,
  'resolved before the deadline counts',
);
assert(rated.find((row) => row.id === 's2').onTimePercent === 0, 'resolved late does not');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
