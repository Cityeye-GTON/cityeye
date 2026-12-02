#!/usr/bin/env node
/** Unit tests for lib/waste/briefing.js. Run: node scripts/testWasteBriefing.mjs */
import {
  acceptDraft,
  briefingFallback,
  buildBriefingFacts,
  buildBriefingMessages,
  numbersAreGrounded,
} from '../lib/waste/briefing.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const summary = {
  kpis: [
    {
      id: 'fresh',
      label: 'Актуальность статусов',
      value: 82,
      unit: '%',
      detail: '41 из 50 площадок, отметка за 24 ч',
      target: 'цель ≥ 90%',
      met: false,
    },
    {
      id: 'reaction',
      label: 'Время реакции',
      value: 18.5,
      unit: ' ч',
      detail: 'по 12 заданиям',
      target: 'цель ≤ 24 ч',
      met: true,
    },
    {
      id: 'afterPhoto',
      label: 'Фото «после»',
      value: null,
      unit: '%',
      detail: '0 из 0',
      target: 'цель ≥ 90%',
      met: null,
    },
  ],
  sites: [
    { code: 'S-0013', address: 'ул. Абая 12', overflows: 5, tasks: 4, reports: 6 },
    { code: 'S-0002', address: 'ул. Ленина 3', overflows: 3, tasks: 3, reports: 3 },
    { code: 'S-0040', address: 'мкр. 7', overflows: 1, tasks: 1, reports: 1 },
    { code: 'S-0044', address: 'ул. Мира 1', overflows: 1, tasks: 0, reports: 1 },
    { code: 'S-0050', address: 'ул. Сатпаева 9', overflows: 0, tasks: 1, reports: 2 },
  ],
};
const facts = buildBriefingFacts(summary, { days: 7, directionName: 'Шенгельды' });

console.log('facts');
assert(facts.sites.length === 3, 'at most 3 sites');
assert(facts.sites[0].code === 'S-0013', 'sites keep the summary order');
assert(
  facts.sites.every((s) => s.overflows > 0),
  'only sites that overflowed',
);
assert(facts.overflows === 10, 'total overflows over all sites');
assert(!JSON.stringify(facts).includes('reports'), 'no raw report rows in the facts');

console.log('fallback');
const ru = briefingFallback(facts, 'ru');
assert(ru.startsWith('Справка · Шенгельды за 7 дн.'), 'ru heading');
assert(ru.includes('Актуальность статусов: 82% (цель ≥ 90%) — цель не выполнена.'), 'ru unmet kpi');
assert(ru.includes('Время реакции: 18.5 ч (цель ≤ 24 ч) — цель выполнена.'), 'ru met kpi');
assert(ru.includes('Фото «после»: нет данных.'), 'ru kpi without data');
assert(ru.includes('S-0013, ул. Абая 12 (5)'), 'ru site line');
const kk = briefingFallback(facts, 'kk');
assert(kk.startsWith('Анықтама · Шенгельды, 7 күн.'), 'kk heading');
assert(kk.includes('мақсат орындалмады'), 'kk unmet kpi');
const quiet = briefingFallback(buildBriefingFacts({ kpis: [], sites: [] }, { days: 30 }), 'ru');
assert(quiet.includes('Переполненных площадок за период не отмечено.'), 'ru quiet period');
assert(numbersAreGrounded(ru, facts), 'the fallback itself is grounded');

console.log('model messages');
const messages = buildBriefingMessages(facts, 'kk');
assert(
  messages[0].role === 'system' && messages[0].content.includes('Қазақ тілінде'),
  'kk instructions',
);
assert(JSON.parse(messages[1].content).overflows === 10, 'facts sent as JSON');

console.log('draft checks');
const good =
  'За 7 дней актуальность статусов составила 82% при цели 90%, цель не выполнена. ' +
  'Время реакции 18,5 ч укладывается в норму 24 ч. Чаще всего переполнялась площадка S-0013 (5 раз).';
assert(acceptDraft(good, facts) === good, 'grounded draft is accepted (comma decimal, site code)');
assert(acceptDraft(good.replace('82%', '87%'), facts) === null, 'invented number is rejected');
assert(acceptDraft(good + ' Это нарушение графика.', facts) === null, 'harsh word is rejected');
assert(acceptDraft(good + ' Подготовлено ИИ.', facts) === null, '«ИИ» is rejected');
assert(acceptDraft('Коротко.', facts) === null, 'too short is rejected');
assert(
  acceptDraft(`<think>считаю 99</think>${good}`, facts) === good,
  'thinking block is stripped',
);
assert(acceptDraft(`**${good}**`, facts) === good, 'markdown is stripped');
assert(acceptDraft('x'.repeat(1600), facts) === null, 'too long is rejected');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
