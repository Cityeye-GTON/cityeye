#!/usr/bin/env node
/** Both languages must say the same things. Run: node scripts/testI18n.mjs */
import { DIRECTION_MODULES } from '../lib/directions/modules.js';
import { localized, MESSAGES, translate } from '../lib/i18n/messages.js';
import { SITE_STATUSES } from '../lib/waste/rules.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const placeholders = (text) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join();
const ruKeys = Object.keys(MESSAGES.ru);
const kkKeys = Object.keys(MESSAGES.kk);

assert(
  ruKeys.every((key) => MESSAGES.kk[key]),
  'every Russian text has a Kazakh one',
);
assert(
  kkKeys.every((key) => MESSAGES.ru[key]),
  'no Kazakh text without a Russian one',
);
assert(
  ruKeys.every((key) => placeholders(MESSAGES.ru[key]) === placeholders(MESSAGES.kk[key] ?? '')),
  'both languages use the same placeholders',
);

assert(translate('kk', 'voice.days', { n: 7 }) === '7 күн', 'fills in a value');
assert(translate('ru', 'direction.overdue', { n: 0 }) === 'Просрочено: 0', 'zero is a value');

assert(localized('kk', { name: 'А', name_kk: 'Ә' }, 'name') === 'Ә', 'picks the Kazakh name');
assert(localized('ru', { name: 'А', name_kk: 'Ә' }, 'name') === 'А', 'picks the Russian name');
assert(localized('kk', { name: 'А', name_kk: null }, 'name') === 'А', 'falls back to Russian');

for (const [id, directionModule] of Object.entries(DIRECTION_MODULES)) {
  assert(
    directionModule.screens.every((screen) => screen.label_kk && screen.shortLabel_kk),
    `${id}: screens are named in Kazakh`,
  );
  assert(
    directionModule.roles.every((role) => role.label_kk),
    `${id}: roles are named in Kazakh`,
  );
}
assert(
  Object.values(SITE_STATUSES).every((status) => status.label_kk),
  'site statuses are named in Kazakh',
);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
