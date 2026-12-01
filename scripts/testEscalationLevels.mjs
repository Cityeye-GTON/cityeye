#!/usr/bin/env node
/** Unit tests for lib/directions/escalationLevels. Run: node scripts/testEscalationLevels.mjs */
import { validateLevels, overdueAmount } from '../lib/directions/escalationLevels.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const lvl = (level, over = {}) => ({
  level,
  name: `Ступень ${level}`,
  delay_hours: level * 6,
  enabled: true,
  ...over,
});

console.log('validateLevels');
assert(validateLevels([lvl(1), lvl(2), lvl(3)]).ok, 'full valid set passes');
assert(
  validateLevels([lvl(1), lvl(2, { enabled: false }), lvl(3, { enabled: false, name: '' })]).ok,
  'disabled levels may have no name',
);
const gap = validateLevels([lvl(1), lvl(2, { enabled: false }), lvl(3)]);
assert(!gap.ok && gap.level === 3, 'level 3 without 2 is rejected');
const tooLong = validateLevels([lvl(1), lvl(2, { delay_hours: 721 })]);
assert(!tooLong.ok && tooLong.level === 2, '721 hours is rejected');
assert(!validateLevels([lvl(1, { delay_hours: 1.5 })]).ok, 'fractional hours are rejected');
assert(!validateLevels([lvl(1, { delay_hours: -1 })]).ok, 'negative hours are rejected');
assert(validateLevels([lvl(1), lvl(2, { delay_hours: 720 })]).ok, '720 hours is allowed');
assert(!validateLevels([lvl(1, { name: '   ' })]).ok, 'empty name is rejected');
assert(!validateLevels([lvl(1, { name: 'x'.repeat(61) })]).ok, '61-char name is rejected');
assert(validateLevels([lvl(1, { name: 'x'.repeat(60) })]).ok, '60-char name is allowed');
assert(!validateLevels([lvl(1, { enabled: false })]).ok, 'level 1 cannot be disabled');
assert(!validateLevels([lvl(1), lvl(1)]).ok, 'duplicate levels are rejected');
assert(!validateLevels([lvl(4)]).ok, 'level 4 is rejected');
assert(!validateLevels('x').ok, 'non-array is rejected');
const trimmed = validateLevels([lvl(1, { name: '  Старший  ' })]);
assert(trimmed.ok && trimmed.levels[0].name === 'Старший', 'name is trimmed');
for (const bad of [
  validateLevels([lvl(1), lvl(2, { enabled: false }), lvl(3)]),
  validateLevels([lvl(1, { name: '' })]),
]) {
  assert(!/эскалац/i.test(bad.error), 'error text avoids the internal word');
}

console.log('overdueAmount');
const NOW = Date.parse('2026-11-30T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
assert(
  overdueAmount(ago(6 * 3_600_000 + 59 * 60_000), NOW, 'hours') === 6,
  '6 h 59 min is 6 hours',
);
assert(
  overdueAmount(new Date(NOW + 3_600_000).toISOString(), NOW, 'hours') === 0,
  'future deadline is 0',
);
assert(overdueAmount(ago(2.5 * 86_400_000), NOW, 'days') === 2, '2.5 days is 2 days');
assert(overdueAmount('not a date', NOW, 'hours') === 0, 'bad date is 0');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
