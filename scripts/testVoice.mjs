#!/usr/bin/env node
/** Tests for "Голос района": privacy, analytics, import, bot, audio. Run: node scripts/testVoice.mjs */
import { encodeWav } from '../lib/client/wav.js';
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import { buildVoiceDeepLink, parseVoicePayload } from '../lib/telegram/deepLink.js';
import {
  buildPublicCells,
  buildVoiceAnalytics,
  describeGrowth,
  publicProblemCenter,
} from '../lib/voice/analytics.js';
import { rowsToAppeals } from '../lib/voice/importRows.js';
import { scrubPersonalData } from '../lib/voice/privacy.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

console.log('personal data');
assert(!/7701/.test(scrubPersonalData('Звоните +7 701 123-45-67 вечером')), 'phone with spaces');
assert(!/87011234567/.test(scrubPersonalData('тел 87011234567')), 'phone without spaces');
assert(!/a@b\.kz/.test(scrubPersonalData('почта a@b.kz')), 'email');
assert(scrubPersonalData('ИИН 900101300123').includes('[ИИН]'), '12-digit id');
assert(
  scrubPersonalData('дом 15, кв. 3, с 2024 года') === 'дом 15, кв. 3, с 2024 года',
  'short numbers stay',
);
assert(scrubPersonalData(null) === null, 'null is fine');

console.log('public map');
const near = (lat, lng) => ({ lat, lng });
const cells = buildPublicCells([
  near(50.4111, 80.2271),
  near(50.4112, 80.2272),
  near(50.5, 80.5),
  near(null, null),
]);
assert(cells.length === 1, 'a lone appeal is hidden; no-point appeals are skipped');
assert(cells[0].count === 2, 'neighbours are grouped');
assert(
  cells[0].lat !== 50.4111 && (cells[0].lat * 1000) % 5 < 0.001,
  'position is rounded to the grid',
);
const center = publicProblemCenter({ center_lat: 50.41137, center_lng: 80.22789 });
assert(center.lat !== 50.41137 && center.lng !== 80.22789, 'problem center is rounded');

console.log('growth');
const NOW = Date.parse('2026-11-05T12:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString();
const topics = [
  { id: 't1', name: 'Вода' },
  { id: 't2', name: 'Дороги' },
  { id: 't3', name: 'Свет' },
];
const districts = [{ id: 'd1', name: 'Семей' }];
const a = (topic_id, d, district_id = 'd1') => ({ topic_id, district_id, created_at: daysAgo(d) });
const stats = buildVoiceAnalytics({
  appeals: [
    a('t1', 1),
    a('t1', 2),
    a('t1', 3),
    a('t1', 10),
    a('t1', 12),
    a('t2', 8),
    a('t3', 1, null),
    a('t1', 30),
  ],
  topics,
  districts,
  days: 7,
  now: NOW,
});
const topic = (id) => stats.topics.find((row) => row.id === id);
assert(stats.total === 4, 'only the period counts');
assert(
  topic('t1').current === 3 && topic('t1').previous === 2 && topic('t1').growth === 50,
  '+50%',
);
assert(topic('t2').current === 0 && describeGrowth(topic('t2')) === '-100%', 'decline');
assert(describeGrowth(topic('t3')) === 'новая', 'nothing before is "new", not infinity');
assert(describeGrowth({ current: 0, previous: 0, growth: null }) === '—', 'no data');
assert(stats.topics[0].id === 't1', 'largest first');
assert(stats.districts[0].count === 3 && stats.unknownDistrict === 1, 'by district, unknown apart');
assert(stats.previousTotal === 3, 'the period before is counted for the change');
assert(
  stats.daily.length === 7 && stats.daily.at(-1).date === '2026-11-05',
  'one row per day, today last',
);
assert(
  stats.daily.reduce((sum, row) => sum + row.appeals, 0) === stats.total,
  'days add up to the total',
);

console.log('import');
const topicList = [{ id: 't1', name: 'Вода и канализация' }];
const parsed = rowsToAppeals(
  [
    ['Тема', 'Адрес', 'Широта', 'Долгота', 'Текст', 'Дата', 'ФИО', 'Телефон'],
    [
      'вода и канализация',
      'Семей',
      '50,41',
      '80,22',
      'нет воды',
      '05.11.2026',
      'Иванов',
      '87011234567',
    ],
    ['Вода и канализация', 'Семей', '', '', '', '', 'Иванов', ''],
    ['Космос', 'Семей', '', '', '', '', '', ''],
    ['Вода и канализация', '', '', '', '', '', '', ''],
    ['Вода и канализация', 'x', '200', '80', '', '', '', ''],
    ['Вода и канализация', 'x', '', '', '', 'вчера', '', ''],
  ],
  topicList,
);
assert(parsed.appeals.length === 2, 'valid rows pass');
assert(parsed.errors.length === 4, 'bad rows are reported');
assert(parsed.appeals[0].lat === 50.41, 'decimal comma');
assert(parsed.appeals[0].created_at.startsWith('2026-11-05'), 'ru date');
assert(!JSON.stringify(parsed.appeals).includes('Иванов'), 'name column is never read');
assert(!JSON.stringify(parsed.appeals).includes('8701'), 'phone column is never read');
assert(
  rowsToAppeals([['адрес']], topicList).errors.length === 1,
  'missing topic column is explained',
);

console.log('deep link');
assert(buildVoiceDeepLink('b', 'voice-abai') === 'https://t.me/b?start=voice_voice-abai', 'builds');
assert(parseVoicePayload('voice_voice-abai') === 'voice-abai', 'parses');
assert(parseVoicePayload('voice_../x') === null, 'rejects junk');

console.log('bot conversation');
const CHAT = 7;
const T0 = Date.parse('2026-11-05T10:00:00Z');
function setup({ transcript = 'су жоқ', sttFails = false } = {}) {
  const sent = [];
  const state = { session: null, submitted: [], watchers: [], clock: T0 };
  const tg = {
    sendMessage: async (chatId, text, extra) => sent.push({ text, extra }),
    answerCallback: async () => {},
    downloadFile: async () => ({ bytes: new ArrayBuffer(1), contentType: 'audio/ogg' }),
  };
  const store = {
    getVoiceTopics: async (slug) => (slug === 'voice-abai' ? [{ id: 'tid', name: 'Вода' }] : []),
    isVoiceTopic: async (slug, id) => slug === 'voice-abai' && id === 'tid',
    listVoiceDirections: async () =>
      state.directions ?? [{ slug: 'voice-abai', name: 'Голос района', region: 'область Абай' }],
    getSession: async () => state.session,
    saveSession: async (_c, fields) => (state.session = { ...state.session, ...fields }),
    getSite: async () => null,
    transcribe: async () => {
      if (sttFails) throw new Error('stt down');
      return transcript;
    },
    submitAppeal: async (session, body) => {
      state.submitted.push({ ...session, body });
      return state.submitResult ?? { district: 'город Семей', appeal_id: 'appeal-1' };
    },
    addVoiceWatcher: async (chatId, appealId) => state.watchers.push({ chatId, appealId }),
    listMyAppeals: async () => state.mine ?? [],
    rateProblem: async (problemId, chatId, solved) => {
      state.rated = { problemId, chatId, solved };
      return { rated: true };
    },
  };
  return {
    state,
    sent,
    last: () => sent.at(-1),
    send: (update) =>
      handleTelegramUpdate(update, { tg, store, now: () => state.clock, voice: true }),
  };
}
const chat = { id: CHAT, type: 'private' };
const msg = (fields) => ({ message: { chat, ...fields } });
const press = (data) => ({ callback_query: { id: 'q', data, message: { chat } } });
console.log('resident follows up');
{
  const b = setup();
  await b.send(msg({ text: '/my' }));
  assert(b.last().text.includes('ещё не отправляли'), 'an empty list says so');
  b.state.mine = [
    { created_at: '2026-11-01T10:00:00Z', topic: { name: 'Вода' }, problem: null },
    {
      created_at: '2026-11-02T10:00:00Z',
      topic: { name: 'Свет' },
      problem: { status: 'resolved', resolution_note: 'Заменили лампы' },
    },
  ];
  await b.send(msg({ text: '/my' }));
  assert(b.last().text.includes('Вода: принято'), 'a new appeal is accepted');
  assert(
    b.last().text.includes('Свет: решено: Заменили лампы'),
    'a solved one shows what was done',
  );

  const problemId = '11111111-2222-3333-4444-555555555555';
  await b.send(press(`rate:${problemId}:n`));
  assert(
    b.state.rated?.problemId === problemId && b.state.rated.solved === false,
    'records not solved',
  );
  assert(b.last().text.includes('учтён'), 'thanks the person');

  const joined = setup();
  joined.state.submitResult = {
    appeal_id: 'a2',
    problem_id: 'p1',
    problem_created: false,
    problem_appeals: 6,
  };
  await joined.send(msg({ text: '/start voice_voice-abai' }));
  await joined.send(press('vt:tid'));
  await joined.send(msg({ location: { latitude: 50.41, longitude: 80.22 } }));
  await joined.send(msg({ text: 'опять нет воды' }));
  await joined.send(press('vc:send'));
  assert(
    joined.last().text.includes('уже сообщали: обращений 6'),
    'says the problem is already known',
  );
}

console.log('resident hears back');
{
  const b = setup();
  await b.send(msg({ text: '/start voice_voice-abai' }));
  await b.send(press('vt:tid'));
  await b.send(msg({ location: { latitude: 50.41, longitude: 80.22 } }));
  await b.send(msg({ text: 'нет воды' }));
  await b.send(press('vc:send'));
  assert(b.state.watchers.length === 1, 'an appeal with a point is remembered');
  assert(b.state.watchers[0].appealId === 'appeal-1', 'for that appeal');
  assert(b.last().text.includes('мы сообщим'), 'the person is told what to expect');

  const noPoint = setup();
  await noPoint.send(msg({ text: '/start voice_voice-abai' }));
  await noPoint.send(press('vt:tid'));
  await noPoint.send(msg({ text: 'Семей, Абая 1' }));
  await noPoint.send(msg({ text: 'нет воды' }));
  await noPoint.send(press('vc:send'));
  assert(noPoint.state.watchers.length === 0, 'an address alone is not remembered');
  assert(!noPoint.last().text.includes('мы сообщим'), 'and promises nothing');
}

const toDetails = async (b) => {
  await b.send(msg({ text: '/start voice_voice-abai' }));
  await b.send(press('vt:tid'));
  await b.send(msg({ location: { latitude: 50.41, longitude: 80.22 } }));
};

{
  const b = setup();
  await b.send(msg({ text: '/start voice_voice-abai' }));
  assert(
    b.last().extra.reply_markup.inline_keyboard[0][0].callback_data === 'vt:tid',
    'offers topics',
  );
  assert(
    b
      .last()
      .extra.reply_markup.inline_keyboard.flat()
      .every((k) => k.callback_data.length <= 64),
    'buttons fit the limit',
  );
  await b.send(press('vt:tid'));
  assert(b.last().extra.reply_markup.keyboard[0][0].request_location === true, 'asks for location');
  await b.send(msg({ location: { latitude: 50.41, longitude: 80.22 } }));
  assert(
    b.last().text.includes('Имя и телефон указывать не нужно'),
    'asks for details, warns about personal data',
  );
  assert(b.state.submitted.length === 0, 'nothing saved yet');
  await b.send(msg({ voice: { file_id: 'v', duration: 5 } }));
  assert(b.state.submitted.length === 0, 'the appeal is shown first, not sent');
  assert(
    b.last().text.includes('Проверьте обращение') &&
      b.last().text.includes('Тема: Вода') &&
      b.last().text.includes('Описание: су жоқ'),
    'the check lists topic and description',
  );
  assert(
    b
      .last()
      .extra.reply_markup.inline_keyboard.flat()
      .some((k) => k.callback_data === 'vc:send'),
    'offers to send',
  );
  await b.send(press('vc:send'));
  const saved = b.state.submitted[0];
  assert(
    saved?.body === 'су жоқ' && saved.voice_lat === 50.41 && saved.voice_topic_id === 'tid',
    'voice saved as text with the point',
  );
  assert(b.last().text.includes('город Семей'), 'tells the district');
  assert(
    b.last().extra.reply_markup.keyboard?.[0]?.[0]?.text === '📝 Сообщить о проблеме',
    'the main menu replaces the location keyboard',
  );
  assert(b.state.session.voice_step === null, 'conversation ends');
}
{
  const b = setup();
  await b.send(msg({ text: '/start voice_voice-abai' }));
  await b.send(press('vt:tid'));
  await b.send(msg({ text: 'Семей, ул. Абая' }));
  await b.send(press('vs:skip'));
  await b.send(press('vc:send'));
  assert(
    b.state.submitted[0].voice_address === 'Семей, ул. Абая' && b.state.submitted[0].body === null,
    'address and no description',
  );
}
{
  const b = setup({ sttFails: true });
  await toDetails(b);
  await b.send(msg({ voice: { file_id: 'v', duration: 5 } }));
  assert(
    b.state.submitted.length === 0 && b.last().text.includes('текстом'),
    'failed recognition asks for text, keeps the conversation',
  );
  await b.send(msg({ text: 'нет воды' }));
  await b.send(press('vc:send'));
  assert(b.state.submitted[0]?.body === 'нет воды', 'text then works');
}
{
  const b = setup({ transcript: '   ' });
  await toDetails(b);
  await b.send(msg({ voice: { file_id: 'v', duration: 5 } }));
  assert(b.state.submitted.length === 0, 'empty recognition is not saved');
  await b.send(msg({ voice: { file_id: 'v', duration: 500 } }));
  assert(b.last().text.includes('длинное'), 'long voice is refused');
}
{
  const b = setup();
  await b.send(press('vt:tid'));
  assert(b.last().text.includes('Сообщить о проблеме'), 'button without a conversation');
  await b.send(msg({ text: '/start voice_voice-abai' }));
  await b.send(press('vt:forged'));
  assert(b.state.session.voice_step === 'topic', 'forged topic is refused');
  await b.send(msg({ text: '/start voice_nope' }));
  assert(b.last().text.includes('не найдено'), 'unknown direction');
}
{
  const b = setup();
  await toDetails(b);
  await b.send(msg({ text: 'первое' }));
  await b.send(press('vc:send'));
  await toDetails(b);
  await b.send(msg({ text: 'второе' }));
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'second appeal within 30 s is refused');
  b.state.clock += 31_000;
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 2, 'allowed after the interval');
}

console.log('menu and steps');
{
  const b = setup();
  await b.send(msg({ text: '/start' }));
  const menu = b
    .last()
    .extra.reply_markup.keyboard.flat()
    .map((k) => k.text);
  assert(
    menu.includes('📝 Сообщить о проблеме') && menu.includes('📋 Мои обращения'),
    'welcome shows the menu',
  );

  await b.send(msg({ text: '📝 Сообщить о проблеме' }));
  assert(b.state.session.voice_slug === 'voice-abai', 'one direction starts at once');
  const topicKeys = b.last().extra.reply_markup.inline_keyboard.flat();
  assert(
    topicKeys.some((k) => k.callback_data === 'vt:tid'),
    'shows topics',
  );
  assert(
    topicKeys.some((k) => k.callback_data === 'vc:cancel'),
    'and a way out',
  );

  await b.send(press('vt:tid'));
  const placeKeys = b
    .last()
    .extra.reply_markup.keyboard.flat()
    .map((k) => k.text);
  assert(
    placeKeys.includes('⬅️ Назад') && placeKeys.includes('✖️ Отмена'),
    'place step can go back',
  );
  await b.send(msg({ text: '⬅️ Назад' }));
  assert(b.state.session.voice_step === 'topic', '"Back" is not taken for an address');

  await b.send(press('vt:tid'));
  await b.send(msg({ text: 'Семей, Абая 1' }));
  await b.send(press('vc:back'));
  assert(
    b.state.session.voice_step === 'place' && b.state.session.voice_address === null,
    'back from the description asks the place again',
  );
  await b.send(msg({ text: 'Семей, Абая 2' }));
  await b.send(msg({ text: 'нет света' }));
  await b.send(msg({ text: 'нет света второй день' }));
  assert(
    b.state.session.voice_step === 'confirm' &&
      b.state.session.voice_body === 'нет света второй день',
    'a new text at the check replaces the description',
  );
  await b.send(press('vc:back'));
  assert(b.state.session.voice_step === 'details', '"Edit" goes back to the description');

  await b.send(press('vc:cancel'));
  assert(
    b.state.session.voice_step === null && b.state.submitted.length === 0,
    'cancel drops the draft and sends nothing',
  );
  assert(b.last().text.includes('отменено'), 'and says so');
  assert(b.last().extra.reply_markup.keyboard, 'with the menu back');
}
{
  const b = setup();
  b.state.directions = [
    { slug: 'voice-abai', name: 'Голос района', region: 'область Абай' },
    { slug: 'voice-other', name: 'Голос района', region: 'Қонаев' },
  ];
  await b.send(msg({ text: '/new' }));
  const keys = b.last().extra.reply_markup.inline_keyboard.flat();
  assert(
    keys.length === 2 && keys[0].callback_data === 'vd:voice-abai',
    'several directions: choose one',
  );
  await b.send(press('vd:voice-forged'));
  assert(b.last().text.includes('не найдено'), 'a forged direction is refused');
  await b.send(press('vd:voice-abai'));
  assert(b.state.session.voice_step === 'topic', 'a chosen direction starts the appeal');

  const none = setup();
  none.state.directions = [];
  await none.send(msg({ text: '📝 Сообщить о проблеме' }));
  assert(none.last().text.includes('не принимаются'), 'no directions: says so');
}
{
  const b = setup();
  await b.send(msg({ text: '/help' }));
  assert(b.last().text.includes('Мои обращения'), '/help explains');
  await b.send(msg({ text: '🌐 Қазақша' }));
  assert(b.state.session.lang === 'kk', 'the menu switches language');
  assert(
    b.last().extra.reply_markup.keyboard[0][0].text === '📝 Мәселе туралы хабарлау',
    'and redraws itself in Kazakh',
  );
  await b.send(msg({ text: '📋 Мои обращения' }));
  assert(b.last().text.includes('өтініш'), 'an old Russian button still works, answered in Kazakh');
}

console.log('wav');
const wav = new DataView(encodeWav(new Float32Array([0, 1, -1, 2]), 16000));
const ascii = (o, n) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => wav.getUint8(o + i)));
assert(
  ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE' && ascii(36, 4) === 'data',
  'valid headers',
);
assert(wav.getUint32(24, true) === 16000 && wav.getUint16(22, true) === 1, '16 kHz mono');
assert(wav.getUint32(40, true) === 8, 'data size');
assert(wav.getInt16(46, true) === 0x7fff && wav.getInt16(48, true) === -0x7fff, 'full scale');
assert(wav.getInt16(50, true) === 0x7fff, 'out of range is clamped');

console.log('\nrestore link for «Мои обращения»');
{
  const { parseMineHash, mineLink, problemStage } = await import(
    '../components/voice/public/publicText.js'
  );
  const a = '11111111-2222-4333-8444-555555555555';
  const b = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
  assert(parseMineHash(`#mine=${a},${b}`).join() === `${a},${b.toLowerCase()}`, 'two ids, case folded');
  assert(parseMineHash(`#mine=${a},${a}`).length === 1, 'duplicates dropped');
  assert(parseMineHash('#mine=1;drop table,<script>').length === 0, 'junk ignored');
  assert(parseMineHash('#other=1').length === 0, 'no mine part');
  const many = Array.from({ length: 25 }, (_, i) => a.slice(0, -2) + String(i).padStart(2, '0'));
  assert(parseMineHash(`#mine=${many.join(',')}`).length === 20, 'at most 20');
  assert(
    mineLink('https://x.kz', 'voice-abai', [a]) === `https://x.kz/d/voice-abai/feed#mine=${a}`,
    'link points to the feed',
  );
  const link = mineLink('https://x.kz', 'voice-abai', [a, b]);
  assert(parseMineHash(new URL(link).hash).length === 2, 'link round-trips');
  assert(problemStage({ status: 'dismissed' }) === 'dismissed', 'dismissed stage');
}

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
