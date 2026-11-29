#!/usr/bin/env node
/** Unit tests for lib/demo/refreshGuard.js. Run: node scripts/testDemoGuard.mjs */
import { decideRefresh, LINKED } from '../lib/demo/refreshGuard.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const zeroReal = { waste_sites: 0, voice_appeals: 0, voice_problems: 0 };

console.log('nothing real');
const clear = decideRefresh({ real: zeroReal, linked: {} });
assert(clear.go && clear.blockers.length === 0, 'goes on');
assert(Object.keys(clear.detach).length === 0, 'detaches nothing');
assert(decideRefresh().go, 'no counts at all: goes on');

console.log('real rows in a direction');
const realSite = decideRefresh({ real: { ...zeroReal, waste_sites: 2 } });
assert(!realSite.go, 'a real site stops it');
assert(realSite.message.includes('waste_sites') && realSite.message.includes('2'), 'says what');

console.log('rows of real people under demo rows');
for (const [key] of LINKED) {
  if (key.startsWith('telegram_sessions') || key.startsWith('public_tickets')) continue;
  const result = decideRefresh({ real: zeroReal, linked: { [key]: 1 } });
  assert(
    !result.go && result.blockers.some((b) => b.table === key && b.count === 1),
    `${key} stops it and is listed`,
  );
}
const several = decideRefresh({
  real: zeroReal,
  linked: { voice_appeal_owners: 3, 'public_tickets.voice_appeal': 1 },
});
assert(
  several.message.includes('voice_appeal_owners 3') &&
    several.message.includes('public_tickets.voice_appeal 1') &&
    several.message.includes('nothing was changed'),
  'the message lists every table with its count',
);

console.log('ticket numbers of demo rows');
for (const key of ['public_tickets.voice_appeal', 'public_tickets.waste_report']) {
  const only = decideRefresh({ real: zeroReal, linked: { [key]: 3 } });
  assert(only.go && only.blockers.length === 0, `${key} without a subscription does not stop it`);
}
const followed = decideRefresh({
  real: zeroReal,
  linked: { 'public_tickets.voice_appeal': 1, ticket_subscriptions: 1 },
});
assert(
  !followed.go &&
    followed.blockers.length === 1 &&
    followed.blockers[0].table === 'ticket_subscriptions',
  'with a subscription it still stops (the subscription is listed)',
);

console.log('staff notes on demo problems');
assert(
  !LINKED.some(
    ([key, table]) => key === 'voice_problem_updates' || table === 'voice_problem_updates',
  ),
  'progress notes are not counted (they go with the demo problem)',
);
assert(
  decideRefresh({ real: zeroReal, linked: { voice_problem_updates: 4 } }).go,
  'rehearsal notes do not stop a refresh',
);

console.log('telegram sessions');
const sessions = decideRefresh({
  real: zeroReal,
  linked: { 'telegram_sessions.site_id': 2, 'telegram_sessions.carrier_task_id': 1 },
});
assert(sessions.go, 'a session on a demo site or task does not stop it');
assert(
  sessions.detach['telegram_sessions.site_id'] === 2 &&
    sessions.detach['telegram_sessions.carrier_task_id'] === 1,
  'those sessions are detached',
);
const mixed = decideRefresh({
  real: zeroReal,
  linked: { 'telegram_sessions.site_id': 1, telegram_watchers: 1 },
});
assert(!mixed.go && mixed.blockers.length === 1, 'a watcher still stops it');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
