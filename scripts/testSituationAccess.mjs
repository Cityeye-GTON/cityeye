#!/usr/bin/env node
/** Who may open the situation center. Run: node scripts/testSituationAccess.mjs */
import { canSeeSituation, SITUATION_ROLES } from '../lib/server/situationRead.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

assert(SITUATION_ROLES.join() === 'leader,akimat', 'roles are leader and akimat');
for (const role of ['leader', 'akimat']) assert(canSeeSituation(role) === true, `${role} sees it`);
for (const role of ['operator', 'service', 'inspector', 'carrier', 'resident', undefined, null, ''])
  assert(canSeeSituation(role) === false, `${String(role)} does not`);

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll situation access checks passed');
