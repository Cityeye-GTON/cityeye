#!/usr/bin/env node
/** «Кому передавать»: who may change rules, and how a cell reads. Run: node scripts/testVoiceRouting.mjs */
import { STAFF_MESSAGES } from '../lib/i18n/staffMessages.js';
import { routingCell, routingRefusal } from '../lib/voice/routing.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

console.log('Who may change rules');
assert(routingRefusal({ role: 'akimat', viaDemo: false }) === null, 'akimat account: allowed');
const demo = routingRefusal({ role: 'akimat', viaDemo: true });
assert(demo?.status === 403 && typeof demo.error === 'string', 'demo akimat: 403');
assert(routingRefusal({ role: 'operator', viaDemo: false })?.status === 403, 'operator: 403');
assert(routingRefusal({ role: 'service', viaDemo: false })?.status === 403, 'service: 403');
assert(
  routingRefusal({ role: 'akimat', viaDemo: true }, { reading: true }) === null,
  'demo akimat may look',
);
assert(
  routingRefusal({ role: 'operator', viaDemo: false }, { reading: true })?.status === 403,
  'operator may not look',
);

console.log('A cell');
const t = (key, params = {}) =>
  STAFF_MESSAGES.ru[key].replace(/\{(\w+)\}/g, (m, name) => params[name] ?? m);
const services = [
  { id: 's1', name: 'Отдел дорог и строительства', deadline_days: 30 },
  { id: 's2', name: 'Отдел ЖКХ', deadline_days: 14 },
];
const name = (item) => item.name;
const plain = routingCell({ value: null, topicService: services[0], services, t, name });
assert(!plain.isRule, 'no rule: default');
assert(
  plain.defaultLabel.startsWith('по теме'),
  'default reads «по теме» first, so a cut-off cell still says it',
);
assert(plain.title.includes('Отдел дорог и строительства'), 'default: full topic service in title');
const rule = routingCell({ value: 's2', topicService: services[0], services, t, name });
assert(rule.isRule, 'rule: marked as a rule');
assert(
  rule.title.includes('Отдел ЖКХ') && rule.title !== plain.title,
  'rule: its service in title',
);
assert(!rule.defaultLabel.startsWith('Отдел'), 'rule cell text differs from a default cell');
const same = routingCell({ value: 's1', topicService: services[0], services, t, name });
assert(same.isRule, 'a rule naming the topic service is still a rule');
const none = routingCell({ value: null, topicService: undefined, services, t, name });
assert(!none.isRule && none.title.length > 0, 'topic without service: still a title');
for (const lang of ['ru', 'kk']) {
  for (const key of ['routing.default', 'routing.defaultTitle', 'routing.ruleTitle']) {
    assert(Boolean(STAFF_MESSAGES[lang][key]), `${lang}: ${key}`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nRouting checks passed');
