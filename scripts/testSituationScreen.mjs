#!/usr/bin/env node
/**
 * The situation screen: a late answer never overwrites a newer one,
 * housekeeping lines stay out of the feed, times are Almaty time.
 * Run: node scripts/testSituationScreen.mjs
 */
import { HOUSEKEEPING_RULES, readEvents } from '../lib/server/situationRead.js';
import {
  createRefreshGate,
  formatClock,
  formatEventTime,
} from '../lib/directions/situationView.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

console.log('Refresh order');
const gate = createRefreshGate();
const first = gate.begin();
const second = gate.begin();
assert(first.signal.aborted === true, 'a new request aborts the previous one');
assert(second.signal.aborted === false, 'the new one runs');
assert(gate.isLatest(first.id) === false, 'a late older answer is not applied');
assert(gate.isLatest(second.id) === true, 'the newest answer is applied');
gate.stop();
assert(second.signal.aborted === true && gate.isLatest(second.id) === false, 'stop drops all');

console.log('Events feed');
assert(
  HOUSEKEEPING_RULES.join() ===
    'daily_digest,member_changed,settings_changed,routing_rule_changed,service_saved,topic_saved,telegram_connected,ai_topic_suggested,topic_auto_confirm_failed',
  'housekeeping rules listed',
);
const calls = [];
const recording = {
  from(table) {
    calls.push(['from', table]);
    const query = new Proxy(
      {},
      {
        get(_target, name) {
          if (name === 'then') {
            return (resolve) => resolve({ data: [{ created_at: 'x', rule: 'problem_resolved' }] });
          }
          return (...args) => {
            calls.push([name, ...args]);
            return query;
          };
        },
      },
    );
    return query;
  },
};
const events = await readEvents(recording, 'dir-1');
const notCall = calls.find(([name]) => name === 'not');
assert(
  notCall?.[1] === 'rule' &&
    notCall?.[2] === 'in' &&
    notCall?.[3] === `(${HOUSEKEEPING_RULES.join(',')})`,
  'the query leaves housekeeping out',
);
assert(events.length === 1, 'rows pass through');
const selectCall = calls.find(([name]) => name === 'select');
assert(
  selectCall?.[1] === 'created_at,rule,level_name:details->>level_name',
  'only the overdue level name is read from details',
);

console.log('Almaty time');
const instant = '2026-11-28T10:05:00Z'; // 15:05 in Almaty (UTC+5)
assert(formatClock(instant) === '15:05', `clock is Almaty time (${formatClock(instant)})`);
assert(
  formatEventTime(instant, new Date('2026-11-28T18:30:00Z')) === '15:05',
  'same Almaty day → only the time',
);
// 20:00 UTC on the 28th is 01:00 on the 29th in Almaty: a different day.
assert(
  formatEventTime(instant, new Date('2026-11-28T20:00:00Z')) === '28.11 15:05',
  `next Almaty day → the date too (${formatEventTime(instant, new Date('2026-11-28T20:00:00Z'))})`,
);
assert(
  formatEventTime('2026-11-28T19:30:00Z', new Date('2026-11-28T20:00:00Z')) === '00:30',
  'after Almaty midnight it is the same day',
);
assert(formatClock('nope') === '—', 'a bad date is a dash');

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll situation screen checks passed');
