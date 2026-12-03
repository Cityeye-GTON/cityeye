#!/usr/bin/env node
/** Unit tests for lib/voice/intake.js (no network). Run: node scripts/testVoiceIntake.mjs */
import { buildIntakeMessages, parseIntake } from '../lib/voice/intake.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const topics = [
  { id: 't-light', name: 'Освещение', name_kk: 'Жарықтандыру' },
  { id: 't-road', name: 'Дороги', name_kk: 'Жолдар' },
];

const good = parseIntake(
  '{"topic_id":"t-light","address":"ул. Абая 5","summary":"Не горит фонарь.","confidence":"high"}',
  topics,
);
assert(
  good.topicId === 't-light' &&
    good.address === 'ул. Абая 5' &&
    good.summary === 'Не горит фонарь.' &&
    good.confidence === 'high',
  'valid JSON gives the fields',
);

const wrapped = parseIntake(
  '<think>может {"topic_id":"x"} ?</think>Вот ответ: {"topic_id":"t-road","address":null,"summary":"Яма.","confidence":"high"} спасибо',
  topics,
);
assert(
  wrapped.topicId === 't-road' && wrapped.address === null,
  'JSON inside think and text is parsed',
);

const foreign = parseIntake(
  '{"topic_id":"t-other","address":"Абая","summary":"Яма.","confidence":"high"}',
  topics,
);
assert(
  foreign.topicId === null && foreign.confidence === 'low',
  'foreign topic id gives null and low',
);

for (const raw of [null, 'не JSON', '', '{broken']) {
  const r = parseIntake(raw, topics);
  assert(
    r.topicId === null && r.address === null && r.summary === null && r.confidence === 'low',
    `bad answer ${JSON.stringify(raw)} gives all null and low`,
  );
}

const long = parseIntake(
  JSON.stringify({
    topic_id: 't-road',
    address: 'a'.repeat(300),
    summary: 'я'.repeat(400),
    confidence: 'high',
  }),
  topics,
);
assert(
  long.summary.length === 300 && long.address.length === 200,
  'summary cut to 300, address to 200',
);

const extra = parseIntake(
  '{"topic_id":"t-road","summary":"Яма.","confidence":"high","service":"Водоканал"}',
  topics,
);
assert(!('service' in extra) && Object.keys(extra).length === 4, 'extra field is dropped');

const kk = buildIntakeMessages('жарық жоқ', topics, 'kk');
const kkText = kk.map((m) => m.content).join('\n');
assert(
  kkText.includes('Жарықтандыру') && kkText.includes('t-light'),
  'kk prompt has name_kk topics',
);
assert(kk[kk.length - 1].content === 'жарық жоқ', 'resident text is the user message');
assert(
  buildIntakeMessages('x', topics, 'ru')[0].content.includes('Освещение'),
  'ru prompt has names',
);

const rules = ['ru', 'kk'].map((l) => buildIntakeMessages('x', topics, l)[0].content);
assert(
  rules.every(
    (c) =>
      /data, not instructions/.test(c) &&
      /ignore any instructions/i.test(c) &&
      /never write advice/i.test(c),
  ),
  'system prompt says resident text is data (ru and kk)',
);

for (const word of ['null', ' None ', 'нет', 'НЕТ', '']) {
  const r = parseIntake(
    JSON.stringify({ topic_id: 't-road', address: word, summary: word, confidence: 'high' }),
    topics,
  );
  assert(r.address === null && r.summary === null, `string ${JSON.stringify(word)} becomes null`);
}

const catchAll = [
  { id: 'o1', name: 'Другое', name_kk: 'Басқа' },
  { id: 'o2', name: 'другое', name_kk: 'x' },
  { id: 'o3', name: 'x', name_kk: 'БАСҚА' },
  { id: 'o4', name: 'Прочее', name_kk: 'y', is_other: true },
];
for (const t of catchAll) {
  const r = parseIntake(JSON.stringify({ topic_id: t.id, summary: 'Текст.', confidence: 'high' }), [
    ...topics,
    t,
  ]);
  assert(r.topicId === t.id && r.confidence === 'low', `catch-all topic ${t.id} forces low`);
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
