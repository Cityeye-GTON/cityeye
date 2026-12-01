#!/usr/bin/env node
/** Unit tests for lib/directions/escalationLevels. Run: node scripts/testEscalationLevels.mjs */
import {
  draftToLevels,
  escalationStepLine,
  levelsToDraft,
  mergeLevelsDraft,
  overdueAmount,
  sameLevels,
  validateLevels,
} from '../lib/directions/escalationLevels.js';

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

console.log('settings form draft');
const stored = [
  {
    level: 1,
    name: 'Ответственный',
    delay_hours: 0,
    enabled: true,
    recipients: [{ recipient: 'a' }],
  },
  { level: 2, name: null, delay_hours: null, enabled: false, recipients: [] },
  { level: 3, name: null, delay_hours: null, enabled: false, recipients: [] },
];
const draft = levelsToDraft(stored);
assert(draft[1].name === '' && draft[1].delay === '', 'empty level shows empty fields');
const sent = draftToLevels(draft, stored);
assert(
  sent.every((item) => Number.isInteger(item.delay_hours)),
  'switched-off levels with empty hours still send whole hours',
);
assert(sameLevels(sent, stored), 'an untouched form has nothing to save');
const edited = draft.map((row) =>
  row.level === 2 ? { ...row, name: 'Начальник отдела', delay: '24', enabled: true } : row,
);
assert(!sameLevels(draftToLevels(edited, stored), stored), 'an edit is something to save');
assert(
  draftToLevels(
    edited.map((r) => (r.level === 2 ? { ...r, delay: '' } : r)),
    stored,
  )[1].delay_hours === null,
  'empty hours on a switched-on level are left for validateLevels to flag',
);
// A recipient is removed from level 1 while level 2 has unsaved edits.
const afterRemove = stored.map((item) => (item.level === 1 ? { ...item, recipients: [] } : item));
const merged = mergeLevelsDraft(edited, stored, afterRemove);
assert(
  merged[1].name === 'Начальник отдела' && merged[1].delay === '24' && merged[1].enabled,
  'removing a recipient keeps unsaved edits',
);
assert(merged[0].name === 'Ответственный', 'untouched rows take the new stored values');
const renamed = stored.map((item) => (item.level === 3 ? { ...item, name: 'Заместитель' } : item));
assert(
  mergeLevelsDraft(edited, stored, renamed)[2].name === 'Заместитель',
  'an untouched row follows the server',
);

console.log('History line on a card');
// The card passes its own time formatter; the line keeps whatever it writes.
const fmt = (value) => `T(${value})`;
const step = (over) => ({
  level: 1,
  name: 'Ответственный ЖКХ',
  sent_at: '2026-11-30T13:00:00Z',
  recipients: 2,
  cycle: 1,
  ...over,
});
assert(
  escalationStepLine(step(), 'ru', fmt) ===
    'T(2026-11-30T13:00:00Z) — Ответственный ЖКХ (2 получателя)',
  'ru line uses the card formatter',
);
assert(
  escalationStepLine(step({ name: 'Начальник отдела', recipients: 1 }), 'ru', fmt).endsWith(
    '— Начальник отдела (1 получатель)',
  ),
  'one recipient',
);
assert(escalationStepLine(step({ recipients: 5 }), 'ru', fmt).endsWith('(5 получателей)'), 'five');
assert(
  escalationStepLine(step({ recipients: 11 }), 'ru', fmt).endsWith('(11 получателей)'),
  'eleven',
);
assert(
  escalationStepLine(step({ recipients: 21 }), 'ru', fmt).endsWith('(21 получатель)'),
  'twenty-one',
);
for (const recipients of [0, null, undefined]) {
  assert(
    escalationStepLine(step({ name: 'Ответственный', recipients }), 'ru', fmt) ===
      'T(2026-11-30T13:00:00Z) — Ответственный',
    `no count shown for ${recipients}`,
  );
}
assert(
  escalationStepLine(step({ recipients: 0 }), 'kk', fmt) ===
    'T(2026-11-30T13:00:00Z) — Ответственный ЖКХ',
  'kk: no count shown for 0',
);
assert(
  escalationStepLine(step(), 'kk', fmt) === 'T(2026-11-30T13:00:00Z) — Ответственный ЖКХ (2 алушы)',
  'kk line',
);
assert(
  escalationStepLine(step({ name: '  ' }), 'ru', fmt).endsWith('— Ступень 1 (2 получателя)'),
  'blank name falls back to the level number',
);
assert(
  escalationStepLine(step({ name: null }), 'kk', fmt).endsWith('— 1-саты (2 алушы)'),
  'kk blank name falls back to the level number',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
