#!/usr/bin/env node
/**
 * The resident bot: territory entry, one-time consent, the photo step and the
 * out-of-pilot place check. Fake Telegram and database: nothing is sent or
 * written anywhere. Run: node scripts/testResidentBot.mjs
 */
import { readFileSync } from 'node:fs';
import { createTelegramStore } from '../lib/server/telegramStore.js';
import { BOT_TICKET_TERRITORY } from '../lib/site.js';
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import { CONSENT_TEXTS, CONSENT_VERSION } from '../lib/telegram/consent.js';
import { FREETEXT_TEXTS } from '../lib/telegram/freeTextFlow.js';
import {
  parseTerritoryPayload,
  parseVoicePayload,
  residentBotLink,
} from '../lib/telegram/deepLink.js';
import { matchButton, menuLabels } from '../lib/telegram/menu.js';
import { MAX_PHOTO_BYTES, PHOTO_TEXTS } from '../lib/telegram/photoStep.js';
import { RESIDENT_TEXTS } from '../lib/telegram/residentEntry.js';
import { TICKET_TEXTS } from '../lib/telegram/ticketFlow.js';
import { VOICE_TEXTS } from '../lib/telegram/voiceFlow.js';
import { STAGE_LABELS, STAGE_LABELS_KK } from '../lib/tickets/labels.js';

let failed = 0;
function assert(cond, label, detail) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`);
  if (!cond) failed += 1;
}

const CHAT = 77;
const T0 = Date.parse('2026-11-27T10:00:00Z');
const TOPICS = [
  {
    id: 'roads',
    name: 'Дороги и тротуары',
    name_kk: 'Жолдар мен тротуарлар',
    photo_required: true,
  },
  { id: 'other', name: 'Другое', name_kk: 'Басқа', photo_required: false },
];
const SEMEY = { latitude: 50.41, longitude: 80.23 };
const TICKET_SECRET = '1a2b3c4d-0000-4000-8000-000000000012';
const ALMATY = { latitude: 43.24, longitude: 76.89 };

// Tiny images sent as files, each with a GPS point in its metadata.
const enc = (text) => [...new TextEncoder().encode(text)];
const be32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le32 = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const jpegSegment = (marker, payload) => [
  0xff,
  marker,
  (payload.length + 2) >> 8,
  (payload.length + 2) & 0xff,
  ...payload,
];
const pngChunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const webpChunk = (type, data) => [...enc(type), ...le32(data.length), ...data];
const webpBody = [
  ...enc('WEBP'),
  ...webpChunk('VP8 ', [1, 2]),
  ...webpChunk('EXIF', enc('GPS50.41')),
];
const FILES = {
  jpeg: new Uint8Array([
    0xff,
    0xd8,
    ...jpegSegment(0xe1, enc('Exif\0\0GPS50.41')),
    ...jpegSegment(0xda, [1, 1, 0, 0, 63, 0]),
    9,
    0xff,
    0xd9,
  ]),
  png: new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
    ...pngChunk('eXIf', enc('GPS50.41')),
    ...pngChunk('IEND', []),
  ]),
  webp: new Uint8Array([...enc('RIFF'), ...le32(webpBody.length), ...webpBody]),
};
const hasGps = (bytes) => new TextDecoder('latin1').decode(bytes).includes('GPS50.41');

function setup({ consented = false, downloadFails = false, bigFile = false } = {}) {
  const sent = [];
  const state = {
    sessions: new Map(),
    consents: new Set(consented ? [`${CHAT}:${CONSENT_VERSION}`] : []),
    consentWrites: [],
    downloads: [],
    uploads: [],
    submitted: [],
    cleared: [],
    appealPhotos: [],
    issuedFor: [],
    subscriptions: [],
    watchers: [],
    confirms: [],
    rates: [],
    clock: T0,
  };
  const tg = {
    sendMessage: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
    answerCallback: async () => {},
    clearButtons: async (chatId, messageId) => state.cleared.push(messageId),
    downloadFile: async (fileId) => {
      state.downloads.push(fileId);
      if (downloadFails) throw new Error('telegram getFile: Bad Request');
      if (!bigFile && FILES[fileId]) {
        return { bytes: FILES[fileId].slice().buffer, contentType: 'application/octet-stream' };
      }
      return {
        bytes: new ArrayBuffer(bigFile ? MAX_PHOTO_BYTES + 1 : 16),
        contentType: 'application/octet-stream',
      };
    },
  };
  const store = {
    getSession: async (chatId) => state.sessions.get(chatId) ?? null,
    saveSession: async (chatId, fields) =>
      state.sessions.set(chatId, { ...state.sessions.get(chatId), ...fields }),
    getSite: async () => null,
    hasConsent: async (chatId, version) => state.consents.has(`${chatId}:${version}`),
    saveConsent: async (chatId, version) => {
      state.consentWrites.push({ chatId, version });
      state.consents.add(`${chatId}:${version}`);
    },
    getVoiceTopics: async (slug) => (slug === 'voice-abai' ? TOPICS : []),
    isVoiceTopic: async (slug, id) => slug === 'voice-abai' && TOPICS.some((t) => t.id === id),
    topicNeedsPhoto: async (slug, id) =>
      Boolean(TOPICS.find((t) => slug === 'voice-abai' && t.id === id)?.photo_required),
    isInsideTerritory: async (slug, lat, lng) =>
      slug === 'voice-abai' && lat > 49 && lat < 52 && lng > 77 && lng < 84,
    uploadPhoto: async (bytes, contentType) => {
      state.uploads.push({ size: bytes.byteLength, contentType, bytes: new Uint8Array(bytes) });
      return `https://x/storage/v1/object/public/reports-images/tg-${state.uploads.length}.jpg`;
    },
    listVoiceDirections: async () => [{ slug: 'voice-abai', name: 'Голос района' }],
    listMyAppeals: async () => [],
    listMyTickets: async (chatId) => {
      state.listedFor = chatId;
      return state.tickets ?? [];
    },
    submitAppeal: async (session, body) => {
      state.submitted.push({ ...session, body });
      return state.submitResult ?? { appeal_id: 'appeal-1' };
    },
    countAppealsSince: async (chatId, sinceIso) => {
      state.countedSince = { chatId, sinceIso };
      return state.dailyCount ?? 0;
    },
    setAppealPhoto: async (appealId, url) => state.appealPhotos.push({ appealId, url }),
    issueAppealTicket: async (appealId) => {
      state.issuedFor.push(appealId);
      return state.ticket === undefined ? { code: 'АБ-0012', secret: TICKET_SECRET } : state.ticket;
    },
    subscribeTicket: async (code, secretPrefix, chatId) => {
      state.subscriptions.push({ code, secretPrefix, chatId });
      return { subscribed: true, code, stage: 'received', can_confirm: false };
    },
    addVoiceWatcher: async (chatId, appealId) => state.watchers.push({ chatId, appealId }),
    confirmTicketByChat: async (code, chatId, solved) => {
      state.confirms.push({ code, chatId, solved });
      return state.confirmResult ?? { data: { stage: solved ? 'resolved' : 'reopened' } };
    },
    rateTicket: async (code, chatId, score) => {
      state.rates.push({ code, chatId, score });
      return state.rateResult ?? { data: { code: 'АБ-0012', score } };
    },
    isStaffChat: async () => Boolean(state.staff),
    // The same rule as telegram_claim_freetext in the database.
    claimFreeText: async (chatId, messageId) => {
      const current = state.sessions.get(chatId);
      if (!current) return 'step';
      const take = () => {
        state.sessions.set(chatId, {
          ...current,
          voice_step: 'freetext_wait',
          voice_message_id: messageId,
          voice_wait_at: state.clock,
        });
        return 'claimed';
      };
      // A reading that started over 45 s ago was lost (the request died).
      const lost =
        current.voice_step === 'freetext_wait' &&
        state.clock - (current.voice_wait_at ?? 0) > 45_000;
      if (current.voice_message_id === messageId) return lost ? take() : 'same';
      if (current.voice_step === 'freetext' || current.voice_step === 'freetext_card' || lost) {
        return take();
      }
      return current.voice_step === 'freetext_wait' ? 'busy' : 'step';
    },
    // The same rule as the conditional update in the store: only the reading
    // that still owns the draft may finish it.
    finishFreeText: async (chatId, messageId, fields) => {
      const current = state.sessions.get(chatId);
      if (current?.voice_step !== 'freetext_wait' || current.voice_message_id !== messageId) {
        return false;
      }
      state.sessions.set(chatId, { ...current, ...fields });
      return true;
    },
    addressHasDistrict: async (slug, address) =>
      slug === 'voice-abai' && /семей|абай/i.test(String(address ?? '')),
  };
  const intakeCalls = [];
  const transcribeCalls = [];
  const hang = () => new Promise(() => {});
  const suggestIntake = async (input) => {
    intakeCalls.push(input);
    if (state.intake === 'hang') return hang();
    // A message that comes while the model still thinks (Telegram re-sends it).
    if (state.duringIntake) await state.duringIntake();
    return typeof state.intake === 'function'
      ? state.intake(input)
      : (state.intake ?? { topicId: null, address: null, summary: null, confidence: 'low' });
  };
  const transcribeVoice = async (buffer, filename, options) => {
    transcribeCalls.push({ size: buffer.length, filename, options });
    if (state.transcript === 'hang') return hang();
    return state.transcript ?? null;
  };
  state.intakeCalls = intakeCalls;
  state.transcribeCalls = transcribeCalls;
  const send = (update) =>
    handleTelegramUpdate(update, {
      tg,
      store,
      now: () => state.clock,
      voice: true,
      suggestIntake,
      transcribeVoice,
      readBudgetMs: state.readBudgetMs,
    });
  const session = () => state.sessions.get(CHAT) ?? {};
  const last = () => sent.at(-1);
  const inline = (entry = last()) => entry?.extra?.reply_markup?.inline_keyboard?.flat() ?? [];
  return { sent, state, send, store, session, last, inline };
}

const chat = { id: CHAT, type: 'private' };
const inlineOf = (entry) => entry?.extra?.reply_markup?.inline_keyboard?.flat() ?? [];
const msg = (fields) => ({ message: { chat, ...fields } });
const start = (payload) => msg({ text: payload ? `/start ${payload}` : '/start' });
const press = (data) => ({
  callback_query: { id: 'q', data, message: { message_id: 9, chat } },
});
const photoMsg = (extra = {}) =>
  msg({
    photo: [
      { file_id: 'small', width: 90, height: 90, file_size: 1_000 },
      { file_id: 'large', width: 1280, height: 960, file_size: 200_000 },
      { file_id: 'medium', width: 320, height: 240, file_size: 20_000 },
    ],
    ...extra,
  });

/** From /start abai to the photo step of a topic, consent given. */
async function toPhoto(b, topic) {
  await b.send(start('abai'));
  if (b.session().voice_step === 'consent') await b.send(press('cs:yes'));
  await b.send(press(`vt:${topic}`));
}

console.log('deep links');
assert(parseTerritoryPayload('abai') === 'abai', 'abai');
assert(parseTerritoryPayload('konaev') === 'konaev', 'konaev');
assert(parseTerritoryPayload('zzz') === null, 'unknown payload');
assert(parseTerritoryPayload('abai; drop') === null, 'junk');
assert(parseVoicePayload('voice_voice-abai') === 'voice-abai', 'voice_<slug> still parses');

console.log('consent');
{
  const b = setup();
  await b.send(start('abai'));
  assert(b.session().voice_step === 'consent', 'without consent the bot asks for it first');
  assert(b.session().resident_territory === 'abai', 'remembers the territory');
  assert(
    b.last().text.includes('https://cityeye.cityeye-mvp.workers.dev/privacy'),
    'the consent text links to /privacy',
  );
  const keys = b.inline().map((k) => k.callback_data);
  assert(keys.includes('cs:yes') && keys.includes('cs:no'), 'offers «Согласен» and «Не согласен»');
  assert(!/ИИ/.test(b.last().text), 'no «ИИ» in the consent');

  await b.send(press('cs:yes'));
  assert(
    b.state.consentWrites.length === 1 &&
      b.state.consentWrites[0].chatId === CHAT &&
      b.state.consentWrites[0].version === CONSENT_VERSION,
    'saves the consent with its version',
  );
  assert(b.session().voice_step === 'topic', 'then goes on to the topics');
  assert(
    b.inline().some((k) => k.callback_data === 'vt:roads'),
    'topics are offered',
  );

  // An old «Согласен» pressed again: no error, no second draft started over.
  await b.send(press('vt:other'));
  await b.send(press('cs:yes'));
  assert(b.session().voice_step === 'photo', 'a stale «Согласен» leaves the draft alone');
  assert(!b.last().text.includes('Не получилось'), 'a stale «Согласен» is no error');

  await b.send(start('abai'));
  assert(b.session().voice_step === 'topic', 'a second /start abai goes straight to topics');
}
{
  const b = setup();
  b.state.consents.add(`${CHAT}:2020-01-01`);
  await b.send(start('abai'));
  assert(b.session().voice_step === 'consent', 'consent to an older version is asked again');
}
{
  const b = setup();
  await b.send(start('abai'));
  await b.send(press('cs:no'));
  assert(b.state.consentWrites.length === 0, '«Не согласен» saves nothing');
  assert(!b.session().voice_step, 'no appeal is started');
  assert(b.last().text.includes('без согласия'), 'says an appeal needs consent');
  assert(Boolean(b.last().extra?.reply_markup?.keyboard), 'and shows the menu');
  await b.send(msg({ text: 'привет' }));
  assert(b.state.submitted.length === 0, 'nothing is submitted');
}
{
  const b = setup();
  await b.send(start('voice_voice-abai'));
  assert(b.session().voice_step === 'consent', 'the old voice_<slug> link asks consent too');
  await b.send(msg({ text: 'хочу пожаловаться' }));
  assert(b.session().voice_step === 'consent', 'text at the consent step changes nothing');
  assert(
    b.inline().some((k) => k.callback_data === 'cs:yes'),
    'the consent question is repeated',
  );
}

console.log('territory');
for (const payload of [null, 'zzz']) {
  const b = setup();
  await b.send(start(payload));
  const labels = b.inline().map((k) => k.text);
  const data = b.inline().map((k) => k.callback_data);
  assert(
    labels.includes('Область Абай') && labels.includes('Қонаев'),
    `/start ${payload ?? ''} offers «Область Абай» / «Қонаев»`.trim(),
  );
  assert(data.includes('terr:abai') && data.includes('terr:konaev'), 'as terr: buttons');
}
{
  const b = setup();
  await b.send(press('terr:konaev'));
  assert(b.session().resident_territory === 'konaev', 'Қонаев is remembered');
  assert(b.last().text.includes('QR'), 'Қонаев: scan the QR on the site');
  const labels = b.inline().map((k) => k.text);
  assert(
    labels.some((t) => t.includes('Мои обращения')),
    'Қонаев: «Мои обращения»',
  );
  const find = b.inline().find((k) => k.text.includes('Найти по номеру'));
  assert(
    find?.url === 'https://cityeye.cityeye-mvp.workers.dev/my',
    'Қонаев: «Найти по номеру» opens the site',
  );
  assert(!b.session().voice_step, 'no appeal is started for Қонаев');
  await b.send(press('rs:my'));
  assert(
    b.last().text.includes('Обращений пока нет') && b.state.listedFor === CHAT,
    '«Мои обращения» lists this chat',
  );

  await b.send(press('terr:abai'));
  assert(
    b.session().resident_territory === 'abai' && b.session().voice_step === 'consent',
    'Область Абай starts the appeal (consent first)',
  );
}
{
  const b = setup();
  await b.send(start('konaev'));
  assert(b.last().text.includes('QR'), '/start konaev opens the Қонаев screen');
  await b.send(press('terr:forged'));
  assert(!b.last().text.includes('Не получилось'), 'a forged territory is no error');
}

console.log('photo');
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  assert(b.session().voice_step === 'photo', 'the photo step follows the topic');
  assert(
    !b.inline().some((k) => k.callback_data === 'vp:skip'),
    'a required photo offers no «Без фото»',
  );
  await b.send(msg({ text: 'вот яма' }));
  assert(b.session().voice_step === 'photo', 'text instead of the photo keeps the step');
  assert(b.state.uploads.length === 0, 'and uploads nothing');
  assert(b.last().text.includes('фото'), 'and asks for the photo again');

  await b.send(press('vp:skip'));
  assert(b.session().voice_step === 'photo', '«Без фото» is refused for a required topic');

  await b.send(photoMsg());
  assert(b.state.downloads.at(-1) === 'large', 'downloads the largest size');
  assert(
    b.state.uploads.length === 1 && b.state.uploads[0].contentType === 'image/jpeg',
    'uploads it as an image',
  );
  assert(b.session().voice_photo_url?.endsWith('tg-1.jpg'), 'keeps the photo URL in the draft');
  assert(b.session().voice_step === 'place', 'then asks for the place');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'pdf', mime_type: 'application/pdf', file_size: 10 } }));
  assert(
    b.state.downloads.length === 0 && b.session().voice_step === 'photo',
    'a pdf is not a photo',
  );
  assert(b.last().text.includes('ещё раз'), 'asks for the photo again');
  await b.send(msg({ document: { file_id: 'png', mime_type: 'image/png', file_size: 1_000 } }));
  assert(
    b.state.uploads[0]?.contentType === 'image/png' && b.session().voice_step === 'place',
    'an image sent as a file counts',
  );
  assert(b.state.uploads[0] && !hasGps(b.state.uploads[0].bytes), 'without its GPS metadata');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(
    msg({
      photo: [{ file_id: 'huge', width: 9000, height: 9000, file_size: MAX_PHOTO_BYTES + 1 }],
    }),
  );
  assert(
    b.state.downloads.length === 0 && b.session().voice_step === 'photo',
    'a photo over 10 MB is not downloaded',
  );
  assert(b.last().text.includes('ещё раз'), 'asks again');
}
{
  const b = setup({ consented: true, bigFile: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'nosize', mime_type: 'image/jpeg' } }));
  assert(
    b.state.uploads.length === 0 && b.session().voice_step === 'photo',
    'a file that turns out over 10 MB is not kept',
  );
}
{
  const b = setup({ consented: true, downloadFails: true });
  await toPhoto(b, 'roads');
  await b.send(photoMsg());
  assert(b.session().voice_step === 'photo', 'a failed download keeps the photo step');
  assert(b.last().text.includes('ещё раз'), 'and asks for the photo again');
  assert(!b.last().text.includes('Не получилось сохранить'), 'not the generic failure');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(photoMsg({ media_group_id: 'album-1' }));
  const after = b.sent.length;
  await b.send(photoMsg({ media_group_id: 'album-1' }));
  await b.send(photoMsg({ media_group_id: 'album-1' }));
  assert(b.state.uploads.length === 1, 'an album: one upload');
  assert(b.sent.length === after, 'the rest of the album is ignored quietly');
  assert(b.session().voice_step === 'place', 'still at the place step');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  assert(
    b.inline().some((k) => k.callback_data === 'vp:skip'),
    'an optional photo offers «Без фото»',
  );
  await b.send(press('vp:skip'));
  assert(
    b.session().voice_step === 'place' && !b.session().voice_photo_url,
    '«Без фото» goes to the place',
  );
  await b.send(msg({ text: '⬅️ Назад' }));
  assert(b.session().voice_step === 'photo', '«Назад» from the place returns to the photo');
  await b.send(press('vc:back'));
  assert(b.session().voice_step === 'topic', '«Назад» from the photo returns to the topics');
}

console.log('place');
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  await b.send(press('vp:skip'));
  await b.send(msg({ location: ALMATY }));
  assert(b.session().voice_step === 'place', 'a point in Almaty keeps the place step');
  assert(b.last().text.includes('вне пилота'), 'says the point is outside the pilot');
  assert(b.session().voice_lat == null, 'the point is not kept');
  await b.send(msg({ location: SEMEY }));
  assert(
    b.session().voice_step === 'details' && b.session().voice_lat === SEMEY.latitude,
    'a point in Semey is taken',
  );
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  await b.send(press('vp:skip'));
  await b.send(msg({ text: 'Семей, ул. Абая 1' }));
  assert(b.session().voice_step === 'details', 'an address as text is taken as before');
}

console.log('changing territory');
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(photoMsg());
  await b.send(msg({ text: menuLabels('ru').territory }));
  const s = b.session();
  assert(
    !s.voice_step && !s.voice_topic_id && !s.voice_photo_url && !s.voice_slug,
    '«Сменить территорию» mid-draft clears the draft',
  );
  assert(
    b.inline().some((k) => k.callback_data === 'terr:abai'),
    'and asks for the territory',
  );
}
{
  const b = setup();
  await b.send(start('abai'));
  await b.send(start('konaev'));
  assert(
    !b.session().voice_step && b.session().resident_territory === 'konaev',
    'another /start link at the consent step drops the draft',
  );
  const c = setup({ consented: true });
  await toPhoto(c, 'roads');
  await c.send(start());
  assert(!c.session().voice_step && !c.session().voice_topic_id, '/start at the photo step too');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  await b.send(msg({ text: '✖️ Отмена' }));
  assert(!b.session().voice_step && !b.session().voice_photo_url, 'cancel clears the photo too');
}

console.log('menu');
{
  const b = setup();
  await b.send(start());
  const menu = b.sent
    .flatMap((entry) => entry.extra?.reply_markup?.keyboard?.flat() ?? [])
    .map((k) => k.text);
  assert(menu.includes(menuLabels('ru').territory), 'the menu has «Сменить территорию»');
  assert(matchButton(menuLabels('kk').territory) === 'territory', 'in Kazakh too');
}

console.log('drafts from before the consent and photo steps');
{
  // A draft left at «confirm» by the old flow, and no consent yet.
  const b = setup();
  b.state.sessions.set(CHAT, {
    voice_slug: 'voice-abai',
    voice_step: 'confirm',
    voice_topic_id: 'other',
    voice_address: 'Семей, Абая 1',
    voice_body: 'нет света',
  });
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 0, 'an old draft without consent is not submitted');
  assert(b.session().voice_step === 'consent', 'consent is asked first');
}
{
  // Consent given, but the old draft has no photo for a topic that needs one.
  const b = setup({ consented: true });
  b.state.sessions.set(CHAT, {
    voice_slug: 'voice-abai',
    voice_step: 'confirm',
    voice_topic_id: 'roads',
    voice_address: 'Семей, Абая 1',
    voice_body: 'яма',
  });
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 0, 'a draft without the required photo is not submitted');
  assert(b.session().voice_step === 'photo', 'the photo is asked for');
  await b.send(photoMsg());
  assert(b.session().voice_step === 'place', 'then the draft goes on');
}
{
  // An old draft at «topic» without consent: picking a topic asks consent first.
  const b = setup();
  b.state.sessions.set(CHAT, { voice_slug: 'voice-abai', voice_step: 'topic' });
  await b.send(press('vt:other'));
  assert(b.session().voice_step === 'consent', 'a topic in an old draft asks consent first');
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  await b.send(press('vp:skip'));
  await b.send(msg({ text: 'Семей, Абая 1' }));
  await b.send(msg({ text: 'нет света' }));
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'a complete draft is still submitted');
  assert(b.state.submitted[0]?.voice_photo_url == null, 'without a photo for an optional topic');
}

console.log('photo types');
for (const mime of ['image/svg+xml', 'image/gif', 'image/tiff']) {
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'f', mime_type: mime, file_size: 100 } }));
  assert(b.state.uploads.length === 0 && b.session().voice_step === 'photo', `${mime} is refused`);
}
for (const [mime, file] of [
  ['image/jpeg', 'jpeg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]) {
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  assert(hasGps(FILES[file]), `the ${file} fixture has a GPS point`);
  await b.send(msg({ document: { file_id: file, mime_type: mime, file_size: 100 } }));
  assert(b.state.uploads[0]?.contentType === mime, `${mime} is taken`);
  assert(b.state.uploads[0] && !hasGps(b.state.uploads[0].bytes), `${mime} loses its metadata`);
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'f', mime_type: 'image/jpeg', file_size: 100 } }));
  assert(
    b.state.uploads.length === 0 && b.session().voice_step === 'photo',
    'a «JPEG» file that is no JPEG is not uploaded',
  );
}
for (const mime of ['image/heic', 'image/heif']) {
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'f', mime_type: mime, file_size: 100 } }));
  assert(
    b.state.downloads.length === 0 && b.state.uploads.length === 0,
    `${mime} as a file is not uploaded`,
  );
  assert(
    b.last().text === PHOTO_TEXTS.ru.asPhoto && b.session().voice_step === 'photo',
    `${mime}: asks to send it as a photo`,
  );
}

console.log('a stale «Не согласен»');
{
  const b = setup();
  await b.send(start('abai'));
  await b.send(press('cs:yes'));
  await b.send(press('vt:other'));
  await b.send(press('cs:no'));
  assert(b.session().voice_step === 'photo', 'the draft stays');
  assert(!b.last().text.includes('нельзя'), 'does not say the appeal cannot be taken');
  assert(b.last().text === CONSENT_TEXTS.ru.already, 'says the consent is already given');
}

console.log('staff and carriers under voice: true');
{
  const b = setup();
  b.state.staff = true;
  await b.send(start());
  assert(
    !b.sent.some((entry) => entry.text === RESIDENT_TEXTS.ru.chooseTerritory),
    '/start for a staff chat asks no territory',
  );
  assert(b.last().text.includes('контейнерных площадок'), 'and greets as before');
  await b.send(msg({ text: '/help' }));
  assert(b.last().text.includes('/tasks'), '/help for a staff chat keeps /tasks');
}
{
  const b = setup();
  await b.send(msg({ text: '/help' }));
  assert(b.last().text.includes('/tasks'), 'resident /help mentions /tasks for carriers');
  assert(b.last().text.includes('фото'), 'and the photo step');
}

console.log('the rest of the bot under voice: true');
{
  const SITE = '6aaef31d-c139-4c32-b656-51c710a7e11e';
  const b = setup();
  const statuses = [];
  const watchers = [];
  b.store.getSite = async (id) => (id === SITE ? { id, address: 'ул. Абая 1' } : null);
  b.store.submitStatus = async (siteId, status, url) => statuses.push({ siteId, status, url });
  b.store.addWatcher = async (chatId, siteId) => watchers.push({ chatId, siteId });
  await b.send(start(`site_${SITE}`));
  assert(b.last().text.includes('ул. Абая 1'), 'a site QR shows the site');
  await b.send(press(`st:overflowing:${SITE}`));
  await b.send(photoMsg());
  assert(statuses[0]?.status === 'overflowing', 'site status saved with the photo');
  assert(watchers[0]?.siteId === SITE, 'the resident waits for the "after" photo');
}
{
  const b = setup();
  const subscribed = [];
  b.store.subscribeTicket = async (code, prefix, chatId) => {
    subscribed.push({ code, prefix, chatId });
    return { subscribed: true, code: 'АБ-0001', stage: 'assigned', can_confirm: false };
  };
  await b.send(start('t_AB0001_1a2b3c4d'));
  assert(subscribed[0]?.code === 'AB0001', 'a t_ link subscribes');
  assert(b.last().text.includes('АБ-0001'), 'and names the ticket');
}
{
  const b = setup();
  const connected = new Set();
  b.store.acceptInvite = async (token, chatId) => {
    connected.add(chatId);
    return { accepted: true, purpose: 'carrier', direction: 'Площадки', region: 'Қонаев' };
  };
  b.store.linkAccount = async () => ({ linked: true });
  b.store.disconnectChat = async (chatId) => (connected.delete(chatId) ? 1 : 0);
  await b.send(start(`invite_${'a'.repeat(40)}`));
  assert(b.last().text.includes('новые задания'), 'an invite connects a carrier');
  await b.send(start(`link_${'b'.repeat(40)}`));
  assert(b.last().text.startsWith('Готово'), 'an account link works');
  await b.send(msg({ text: '/stop' }));
  assert(b.last().text.includes('больше не придут'), '/stop disconnects');
}
{
  const TASK = '11111111-1111-4111-8111-111111111111';
  const b = setup();
  const closed = [];
  const task = { id: TASK, status: 'open', assignee_id: 'u1', due_at: '2026-11-27T12:00:00Z' };
  const site = { code: 'S-1', address: 'Абая 1', lat: 43.9, lng: 77.1, direction_id: 'd' };
  b.store.chatUser = async () => 'u1';
  b.store.taskForUser = async (id) =>
    id === TASK ? { task, site, zone: 'Asia/Almaty', role: 'carrier' } : null;
  b.store.listCarrierTasks = async () => ({
    tasks: [{ ...task, waste_sites: site }],
    zone: 'Asia/Almaty',
  });
  b.store.closeTask = async (id, role, url) => {
    closed.push({ id, role, url });
    return {};
  };
  await b.send(msg({ text: '/tasks' }));
  assert(b.last().text.includes('S-1'), '/tasks lists a carrier’s tasks');
  b.state.sessions.set(CHAT, { carrier_step: 'after_photo', carrier_task_id: TASK });
  await b.send(photoMsg());
  assert(closed[0]?.id === TASK && closed[0].url, 'the carrier’s "after" photo closes the task');
}

console.log('Kazakh');
{
  const b = setup();
  await b.send({ message: { chat, from: { language_code: 'kk' }, text: '/start abai' } });
  assert(b.last().text === CONSENT_TEXTS.kk.ask, 'the consent is asked in Kazakh');
  assert(
    b.inline().some((k) => k.text === 'Келісемін'),
    '«Келісемін»',
  );
  const pressKk = (data) => ({
    callback_query: { ...press(data).callback_query, from: { language_code: 'kk' } },
  });
  await b.send(pressKk('cs:yes'));
  await b.send(pressKk('vt:roads'));
  assert(b.last().text === PHOTO_TEXTS.kk.askRequired, 'the photo step in Kazakh');
  await b.send(press('lang:ru'));
  assert(b.last().text === PHOTO_TEXTS.ru.askRequired, 'switching language repeats the photo step');
}

/** A whole appeal up to «Отправить»: topic, photo (or none), point, text. */
async function toConfirm(b, topic = 'roads') {
  await toPhoto(b, topic);
  if (topic === 'roads') await b.send(photoMsg());
  else await b.send(press('vp:skip'));
  await b.send(msg({ location: SEMEY }));
  await b.send(msg({ text: 'яма у дома' }));
}
const STATUS_URL = `https://cityeye.cityeye-mvp.workers.dev/status/${encodeURIComponent('АБ-0012')}?s=${TICKET_SECRET}`;

console.log('submit: the ticket number');
{
  const b = setup({ consented: true });
  await toConfirm(b, 'roads');
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'the appeal is submitted');
  assert(
    b.state.appealPhotos.length === 1 &&
      b.state.appealPhotos[0].appealId === 'appeal-1' &&
      b.state.appealPhotos[0].url.endsWith('tg-1.jpg'),
    'the photo is written to the appeal',
  );
  assert(b.state.issuedFor[0] === 'appeal-1', 'a number is issued for the appeal');
  assert(
    b.state.subscriptions.length === 1 &&
      b.state.subscriptions[0].code === 'АБ-0012' &&
      b.state.subscriptions[0].secretPrefix === '1a2b3c4d' &&
      b.state.subscriptions[0].chatId === CHAT,
    'this chat follows the ticket (code, secret prefix, chat)',
  );
  assert(b.state.watchers.length === 0, 'no voice watcher: the ticket tells about the decision');
  const reply = b.last();
  assert(
    reply.text.includes('Обращение принято. Номер АБ-0012'),
    'the reply names the number',
    reply.text,
  );
  assert(reply.text.includes(STATUS_URL), 'with the status link, as on the site', reply.text);
  assert(
    reply.extra?.reply_markup?.keyboard?.flat().some((k) => k.text === menuLabels('ru').my),
    'and the «Мои обращения» button',
  );
  assert(!b.session().voice_step && !b.session().voice_photo_url, 'the draft is cleared');
  assert(!/ИИ/.test(reply.text), 'no «ИИ»');
}
{
  const b = setup({ consented: true });
  b.state.ticket = null;
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'without a number the appeal still stands');
  assert(b.state.appealPhotos.length === 0, 'no photo, nothing written');
  assert(b.last().text.includes('Обращение принято'), '«Обращение принято»');
  assert(!b.last().text.includes('Номер'), 'without a number');
  assert(b.state.subscriptions.length === 0, 'no subscription');
  assert(
    b.state.watchers.length === 1 && b.state.watchers[0].appealId === 'appeal-1',
    'the voice watcher is added, as before',
  );
}
{
  // The subscription did not go through: the old watcher keeps the resident informed.
  const b = setup({ consented: true });
  b.store.subscribeTicket = async () => ({ subscribed: false, reason: 'limit' });
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.last().text.includes('Номер АБ-0012'), 'the number is still given');
  assert(b.state.watchers.length === 1, 'and the watcher is the fallback');
}

console.log('submit: limits');
{
  const b = setup({ consented: true });
  b.state.dailyCount = 10;
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 0, 'the 11th appeal in a day is not submitted');
  assert(b.last().text.includes('Лимит на сегодня исчерпан'), '«Лимит на сегодня исчерпан»');
  assert(
    b.state.countedSince?.chatId === CHAT &&
      Date.parse(b.state.countedSince.sinceIso) === T0 - 24 * 3600 * 1000,
    'counts this chat over the last 24 hours',
  );
  assert(b.session().voice_step === 'confirm', 'the draft is kept');
}
{
  const b = setup({ consented: true });
  b.state.dailyCount = 9;
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'the 10th appeal goes through');
  b.state.clock += 10_000;
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 1, 'a repeat after 10 s is not submitted');
  assert(b.last().text === VOICE_TEXTS.ru.tooOften, 'the usual «too often»');
}

console.log('«Мои обращения»');
{
  const b = setup({ consented: true });
  await b.send(msg({ text: menuLabels('ru').my }));
  assert(b.last().text.includes('Обращений пока нет'), 'empty: «Обращений пока нет»');
  const report = b.inline().find((k) => k.text.includes('Сообщить'));
  assert(report?.callback_data === 'rs:new', 'with a «Сообщить» button');
  await b.send(press('rs:new'));
  assert(b.session().voice_step === 'topic', '«Сообщить» starts an appeal');

  b.state.tickets = [
    {
      code: 'АБ-0012',
      topic: { name: 'Дороги и тротуары', name_kk: 'Жолдар мен тротуарлар' },
      stage: 'assigned',
      due_at: '2026-12-05T10:00:00Z',
    },
    { code: 'АБ-0007', topic: null, stage: null, due_at: null },
  ];
  await b.send(msg({ text: '/my' }));
  const text = b.last().text;
  assert(text.includes('АБ-0012'), 'the number', text);
  assert(text.includes('Дороги и тротуары'), 'the topic');
  assert(text.includes('Передано службе'), 'the stage, named as on the site');
  assert(text.includes('05.12.2026'), 'the due date');
  assert(/АБ-0007[^\n]*—/.test(text), 'an unknown stage is shown as «—»', text);

  b.state.tickets.push({
    code: null,
    topic: { name: 'Вода', name_kk: 'Су' },
    created_at: '2026-11-20T09:00:00Z',
    problem: { status: 'resolved', resolution_note: 'Починили' },
  });
  await b.send(msg({ text: '/my' }));
  const mixed = b.last().text;
  assert(
    mixed.includes('АБ-0012') && /20\.11\.2026 · Вода · решено: Починили/.test(mixed),
    'numbered and unnumbered appeals are both listed',
    mixed,
  );
}
{
  const b = setup({ consented: true });
  b.state.tickets = [
    { code: null, topic: { name: 'Свет' }, created_at: '2026-11-01T09:00:00Z', problem: null },
  ];
  await b.send(msg({ text: '/my' }));
  const text = b.last().text;
  assert(!text.includes('Обращений пока нет'), 'only unnumbered appeals: not «пока нет»', text);
  assert(/01\.11\.2026 · Свет · принято/.test(text), 'the unnumbered appeal is listed', text);
}
{
  const b = setup({ consented: true });
  b.state.tickets = [
    {
      code: 'АБ-0012',
      topic: { name: 'Дороги и тротуары', name_kk: 'Жолдар мен тротуарлар' },
      stage: 'assigned',
      due_at: '2026-12-05T10:00:00Z',
    },
    {
      code: null,
      topic: { name: 'Вода', name_kk: 'Су' },
      created_at: '2026-11-20T09:00:00Z',
      problem: null,
    },
  ];
  await b.send({ message: { chat, from: { language_code: 'kk' }, text: '/my' } });
  const kk = b.last().text;
  assert(kk.includes('Жолдар мен тротуарлар'), 'Kazakh: the topic in Kazakh', kk);
  assert(kk.includes('Қызметке берілді'), 'Kazakh: the stage in Kazakh', kk);
  assert(/20\.11\.2026 · Су · қабылданды/.test(kk), 'Kazakh: an unnumbered appeal', kk);
}

console.log('one territory gets ticket numbers');
{
  const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert(BOT_TICKET_TERRITORY === 'voice-abai', 'the territory is voice-abai');
  assert(
    /issueTicket\(BOT_TICKET_TERRITORY,/.test(source('../lib/server/telegramStore.js')),
    'the store issues numbers for that constant',
  );
  assert(
    !/'voice-abai'/.test(source('../lib/telegram/voiceFlow.js')),
    'the bot flow does not repeat the slug',
  );
}

console.log('store: one unreadable ticket does not hide the list');
{
  // A fake database: every query chain ends in a promise of {data, error}.
  const answers = {
    voice_appeal_owners: [
      {
        appeal_id: 'a1',
        created_at: '2026-11-27T09:00:00Z',
        voice_appeals: { voice_topics: { name: 'Свет' } },
      },
      {
        appeal_id: 'a2',
        created_at: '2026-11-26T09:00:00Z',
        voice_appeals: { voice_topics: null },
      },
      {
        appeal_id: 'a3',
        created_at: '2026-11-20T09:00:00Z',
        voice_appeals: {
          created_at: '2026-11-20T09:00:00Z',
          voice_topics: { name: 'Вода' },
          voice_problems: { status: 'resolved', resolution_note: 'Починили' },
        },
      },
    ],
    public_tickets: [
      { code: 'АБ-0002', secret: 's1', ref_id: 'a1' },
      { code: 'АБ-0001', secret: 's2', ref_id: 'a2' },
    ],
  };
  const chain = (table) => {
    const result = Promise.resolve({ data: answers[table], error: null });
    const query = { then: (ok, bad) => result.then(ok, bad) };
    for (const name of ['select', 'eq', 'order', 'limit', 'in']) query[name] = () => query;
    return query;
  };
  const fakeDb = {
    from: chain,
    rpc: async (name, args) =>
      args.p_code === 'АБ-0001'
        ? { data: null, error: { message: 'boom' } }
        : { data: { stage: 'in_progress', due_at: '2026-12-01T00:00:00Z' }, error: null },
  };
  const realError = console.error;
  console.error = () => {};
  let rows;
  try {
    rows = await createTelegramStore(fakeDb).listMyTickets(CHAT);
  } catch (error) {
    rows = error;
  } finally {
    console.error = realError;
  }
  assert(Array.isArray(rows) && rows.length === 3, 'all three appeals are listed', String(rows));
  assert(
    rows?.[2]?.code === null &&
      rows[2].topic?.name === 'Вода' &&
      rows[2].created_at === '2026-11-20T09:00:00Z' &&
      rows[2].problem?.status === 'resolved',
    'an appeal without a number is listed too, with its date and problem',
    JSON.stringify(rows?.[2]),
  );
  assert(rows?.[0]?.stage === 'in_progress', 'the readable one has its stage');
  assert(rows?.[1]?.code === 'АБ-0001' && rows[1].stage === null, 'the failing one: stage null');
}

console.log('«Решено?» and the score');
{
  const b = setup();
  await b.send(press('tc:AB0012:y'));
  assert(
    b.state.confirms[0]?.code === 'AB0012' && b.state.confirms[0].solved === true,
    '«Да» is recorded',
  );
  const ask = b.last();
  const keys = inlineOf(ask).map((k) => k.callback_data);
  assert(
    ['1', '2', '3', '4', '5'].every((n) => keys.includes(`ts:AB0012:${n}`)) &&
      keys.includes('ts:AB0012:skip'),
    'then buttons 1–5 and «Пропустить»',
    keys.join(','),
  );
  assert(
    keys.every((k) => k.length <= 64),
    'buttons fit the limit',
  );

  await b.send(press('ts:AB0012:4'));
  assert(
    b.state.rates[0]?.code === 'AB0012' &&
      b.state.rates[0].score === 4 &&
      b.state.rates[0].chatId === CHAT,
    'rateTicket(code, chat, 4)',
  );
  assert(b.last().text.includes('Спасибо'), '«Спасибо»');
  await b.send(press('ts:AB0012:4'));
  assert(
    b.state.rates.length === 2 && b.last().text.includes('Спасибо'),
    'a repeat: «Спасибо», no error',
  );
  assert(!b.sent.some((entry) => entry.text.includes('Не получилось')), 'no failure message');

  b.state.rateResult = { refused: 'Оценка возможна после ответа «Да»' };
  await b.send(press('ts:AB0012:3'));
  assert(b.last().text === 'Оценка возможна после ответа «Да»', 'refused: the reason');
  b.state.rateResult = { notFound: true };
  await b.send(press('ts:AB0012:3'));
  assert(b.last().text.includes('не найдено'), 'not found: says so');

  const before = b.state.rates.length;
  await b.send(press('ts:AB0012:skip'));
  assert(b.state.rates.length === before, '«Пропустить» stores nothing');
  assert(b.last().text === TICKET_TEXTS.ru.skipped, '«Пропустить» answers');
  await b.send(press('ts:AB0012:9'));
  assert(b.state.rates.length === before, 'a forged score is ignored');
}
{
  const b = setup();
  await b.send(press('tc:AB0012:n'));
  assert(b.last().text === 'Вернули в работу', '«Нет»: back to work');
  assert(
    !b.sent.some((entry) => inlineOf(entry).some((k) => k.callback_data?.startsWith('ts:'))),
    '«Нет»: no score asked',
  );
}
{
  const b = setup();
  b.state.confirmResult = { refused: 'Ответ уже принят' };
  await b.send(press('tc:AB0012:y'));
  assert(
    !b.sent.some((entry) => inlineOf(entry).some((k) => k.callback_data?.startsWith('ts:'))),
    'a refused «Да» asks no score',
  );
}
{
  const b = setup();
  const kk = (data) => ({
    callback_query: { ...press(data).callback_query, from: { language_code: 'kk' } },
  });
  await b.send(kk('tc:AB0012:y'));
  assert(b.last().text === TICKET_TEXTS.kk.askScore, 'Kazakh: the score question');
  assert(
    inlineOf(b.last()).some((k) => k.text === TICKET_TEXTS.kk.skip),
    'Kazakh: «Пропустить» in Kazakh',
  );
  await b.send(kk('ts:AB0012:5'));
  assert(b.last().text === TICKET_TEXTS.kk.scored, 'Kazakh: thanks for the score');
  b.state.rateResult = { refused: 'Оценка возможна после ответа «Да»' };
  await b.send(kk('ts:AB0012:5'));
  assert(b.last().text === TICKET_TEXTS.kk.rateRefused, 'Kazakh: the refusal in Kazakh');
  await b.send(kk('ts:AB0012:skip'));
  assert(b.last().text === TICKET_TEXTS.kk.skipped, 'Kazakh: skipped');
}
{
  const b = setup({ consented: true });
  b.state.sessions.set(CHAT, { lang: 'kk' });
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.last().text.includes('Нөмірі АБ-0012'), 'Kazakh: the number', b.last().text);
  b.state.dailyCount = 10;
  b.state.clock += 60_000;
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.last().text === VOICE_TEXTS.kk.dailyLimit, 'Kazakh: the daily limit');
}

console.log('Қонаев stays Қонаев');
{
  const reportLabel = menuLabels('ru').report;
  const entries = [
    ['«📝 Сообщить о проблеме»', msg({ text: reportLabel })],
    ['/new', msg({ text: '/new' })],
    ['«Сообщить» under «Мои обращения»', press('rs:new')],
    ['an old direction button', press('vd:voice-abai')],
  ];
  for (const [name, update] of entries) {
    for (const consented of [false, true]) {
      const b = setup({ consented });
      await b.send(press('terr:konaev'));
      await b.send(update);
      const label = `${name}${consented ? ' (consent given)' : ''}`;
      assert(
        !b.inline().some((k) => k.callback_data?.startsWith('vt:')),
        `${label}: no Abai topics`,
      );
      assert(!b.session().voice_step, `${label}: no draft`);
      assert(b.last().text === RESIDENT_TEXTS.ru.konaevIntro, `${label}: the Қонаев screen`);
      const data = b.inline().map((k) => k.callback_data);
      assert(
        data.includes('rs:my') && data.includes('rs:terr') && b.inline().some((k) => k.url),
        `${label}: «Мои обращения», «Найти по номеру», «Сменить территорию»`,
      );
      assert(b.session().resident_territory === 'konaev', `${label}: still Қонаев`);
    }
  }
}
{
  const b = setup();
  await b.send(start('konaev'));
  await b.send(press('rs:my'));
  assert(b.last().text.includes('Обращений пока нет'), 'Қонаев: an empty «Мои обращения»');
  assert(
    !b.inline().some((k) => k.callback_data === 'rs:new'),
    'Қонаев: an empty list offers no «Сообщить»',
  );
  await b.send(press('rs:terr'));
  assert(
    b.last().text === RESIDENT_TEXTS.ru.chooseTerritory &&
      b.inline().some((k) => k.callback_data === 'terr:abai'),
    '«Сменить территорию» asks the territory',
  );
  await b.send(press('terr:abai'));
  assert(
    b.session().resident_territory === 'abai' && b.session().voice_step === 'consent',
    'switching to Абай starts an appeal',
  );
}
{
  const b = setup({ consented: true });
  await b.send(start('konaev'));
  await b.send(start('abai'));
  assert(
    b.session().resident_territory === 'abai' && b.session().voice_step === 'topic',
    '?start=abai switches a Қонаев chat to Абай',
  );
  const c = setup({ consented: true });
  await c.send(start('konaev'));
  await c.send(start('voice_voice-abai'));
  assert(
    c.session().resident_territory === 'abai' && c.session().voice_step === 'topic',
    'voice_voice-abai switches a Қонаев chat to Абай',
  );
  await c.send(msg({ text: '/new' }));
  assert(
    c.inline().some((k) => k.callback_data === 'vt:roads'),
    'after the switch «Сообщить» gives the Abai topics',
  );
  // Any other voice_<slug> (unknown, or the Қонаев waste slug) keeps Қонаев.
  for (const payload of ['voice_waste-konaev', 'voice_nope']) {
    const d = setup({ consented: true });
    await d.send(start('konaev'));
    await d.send(start(payload));
    await d.send(msg({ text: '/new' }));
    assert(
      d.session().resident_territory === 'konaev' &&
        !d.inline().some((k) => k.callback_data === 'vt:roads'),
      `${payload} does not switch a Қонаев chat to Абай`,
    );
  }
}
{
  // A draft left from before the fix: a Қонаев chat cannot send it.
  const b = setup({ consented: true });
  await toConfirm(b, 'other');
  b.state.sessions.set(CHAT, { ...b.session(), resident_territory: 'konaev' });
  await b.send(press('vc:send'));
  assert(b.state.submitted.length === 0, 'a Қонаев chat sends no Abai appeal');
  assert(b.last().text === RESIDENT_TEXTS.ru.konaevIntro, 'and gets the Қонаев screen');
  assert(!b.session().voice_step, 'the draft is dropped');
}
{
  const b = setup();
  await b.send({ message: { chat, from: { language_code: 'kk' }, text: '/start konaev' } });
  await b.send({ message: { chat, from: { language_code: 'kk' }, text: '/new' } });
  assert(b.last().text === RESIDENT_TEXTS.kk.konaevIntro, 'Kazakh: the Қонаев screen on /new');
}

console.log('«Назад» from the place keeps the photo');
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(photoMsg());
  const url = b.session().voice_photo_url;
  assert(b.session().voice_step === 'place' && url, 'at the place step with a photo');
  await b.send(msg({ text: menuLabels('ru').back }));
  assert(b.session().voice_step === 'photo', '«Назад» goes to the photo step');
  assert(b.session().voice_photo_url === url, 'the photo is kept');
  assert(b.last().text === PHOTO_TEXTS.ru.attached, 'says the photo is attached');
  assert(
    b.inline().some((k) => k.callback_data === 'vp:next'),
    'offers «Дальше»',
  );
  await b.send(press('vp:next'));
  assert(
    b.session().voice_step === 'place' && b.session().voice_photo_url === url,
    '«Дальше» goes on with the same photo',
  );
  await b.send(msg({ text: menuLabels('ru').back }));
  await b.send(msg({ document: { file_id: 'png', mime_type: 'image/png', file_size: 1_000 } }));
  assert(
    b.state.uploads.length === 2 && b.session().voice_photo_url !== url,
    'another photo replaces it',
  );
  await b.send(msg({ location: SEMEY }));
  await b.send(msg({ text: 'яма' }));
  b.state.clock += 60_000;
  await b.send(press('vc:send'));
  assert(
    b.state.submitted[0]?.voice_photo_url === b.state.appealPhotos[0]?.url &&
      b.state.appealPhotos[0]?.url?.endsWith('tg-2.jpg'),
    'the appeal is sent with the last photo',
  );
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'other');
  await b.send(photoMsg());
  await b.send(msg({ text: menuLabels('ru').back }));
  assert(
    b.inline().some((k) => k.callback_data === 'vp:skip'),
    'an optional topic still offers «Без фото»',
  );
  await b.send(press('vp:skip'));
  assert(
    b.session().voice_step === 'place' && !b.session().voice_photo_url,
    '«Без фото» drops the attached photo',
  );
}
{
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(press('vp:next'));
  assert(b.session().voice_step === 'photo', '«Дальше» without a photo keeps the photo step');
}

console.log('the status link is not previewed');
{
  const b = setup({ consented: true });
  await toConfirm(b, 'other');
  await b.send(press('vc:send'));
  assert(b.last().text.includes('?s='), 'the accepted message has the status link');
  assert(b.last().extra?.link_preview_options?.is_disabled === true, 'sent with link previews off');
}

console.log('«Написать своими словами»');
{
  const FT = FREETEXT_TEXTS.ru;
  const said = (b, from) => b.sent.slice(from).map((m) => m.text);
  const text = (id, value) => msg({ message_id: id, text: value });
  const voiceMsg = (id, duration = 12) =>
    msg({ message_id: id, voice: { file_id: 'voice-1', duration, mime_type: 'audio/ogg' } });
  const HIGH = {
    topicId: 'other',
    address: 'Семей, ул. Абая 5',
    summary: 'Во дворе не горит фонарь.',
    confidence: 'high',
  };
  /** From /start abai to «Опишите проблему…», consent given. */
  async function toFreeText(b) {
    await b.send(start('abai'));
    if (b.session().voice_step === 'consent') await b.send(press('cs:yes'));
    await b.send(press('vf:start'));
  }

  {
    const b = setup({ consented: true });
    await b.send(start('abai'));
    const button = b.inline().find((k) => k.callback_data === 'vf:start');
    assert(button?.text === 'Написать своими словами', 'the topic screen offers the button');
    assert(
      b.inline().findIndex((k) => k.callback_data === 'vf:start') === 0,
      'the button comes first',
    );
    assert(
      b.inline().some((k) => k.callback_data === 'vt:roads'),
      'topic buttons stay for those who do not use it',
    );
    await b.send(press('vf:start'));
    assert(b.session().voice_step === 'freetext', 'waits for the words');
    assert(
      b.last().text === 'Опишите проблему своими словами или отправьте голосовое.',
      'asks to describe in own words or by voice',
    );
  }
  {
    const b = setup();
    await b.send(start('abai'));
    assert(b.session().voice_step === 'consent', 'consent is asked first');
    assert(!b.inline().some((k) => k.callback_data === 'vf:start'), 'no button before consent');
    await b.send(press('vf:start'));
    assert(b.session().voice_step === 'consent', 'a forged button press still needs consent');
    assert(b.state.intakeCalls.length === 0, 'nothing is read without consent');
  }

  console.log('  text → card → «Верно» → sent');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    b.state.submitResult = { appeal_id: 'appeal-1', topic_status: 'pending' };
    await toFreeText(b);
    const from = b.sent.length;
    await b.send(text(101, 'Во дворе дома 5 по Абая не горит фонарь, темно'));
    const lines = said(b, from);
    assert(lines[0] === 'Читаю ваше сообщение…', 'says «Читаю ваше сообщение…» first');
    assert(
      lines.at(-1) ===
        'Я понял так:\nТема: Другое\nМесто: Семей, ул. Абая 5\nСуть: Во дворе не горит фонарь.',
      'then the card',
      JSON.stringify(lines.at(-1)),
    );
    assert(!b.last().extra?.parse_mode, 'the card is plain text');
    const keys = b.inline().map((k) => k.callback_data);
    const labels = b.inline().map((k) => k.text);
    assert(
      keys.includes('vf:ok') && keys.includes('vf:fix'),
      'with «Верно, отправить» / «Исправить»',
    );
    assert(
      labels.includes('Верно, отправить') && labels.includes('Исправить'),
      'the button labels',
    );
    assert(b.session().voice_step === 'freetext_card', 'step freetext_card');
    const call = b.state.intakeCalls[0];
    assert(
      call?.text === 'Во дворе дома 5 по Абая не горит фонарь, темно' &&
        call.lang === 'ru' &&
        call.topics.length === TOPICS.length,
      'the model gets the text, the topics and the language',
    );

    await b.send(press('vf:ok'));
    const sentAppeal = b.state.submitted[0];
    assert(b.state.submitted.length === 1, '«Верно» sends the appeal');
    assert(
      sentAppeal?.voice_topic_id === 'other' && sentAppeal.voice_topic_confidence === 'high',
      'with the model topic and its confidence',
    );
    assert(
      sentAppeal?.body === 'Во дворе дома 5 по Абая не горит фонарь, темно',
      'the body is the resident’s own words',
    );
    assert(sentAppeal?.voice_address === 'Семей, ул. Абая 5', 'the address from the words');
    assert(
      b.last().text.startsWith('Принято. Номер АБ-0012. Тему проверит сотрудник.'),
      'pending: «Принято. Номер … Тему проверит сотрудник.»',
      b.last().text,
    );
    assert(b.last().text.includes('/status/'), 'the status link is kept');
    assert(b.last().extra?.link_preview_options?.is_disabled, 'without a preview');
    assert(!b.session().voice_step, 'the draft is cleared');

    await b.send(press('vf:ok'));
    assert(b.state.submitted.length === 1, 'a second «Верно» sends nothing');
  }

  console.log('  the store sends the model topic as model');
  {
    let rpcArgs = null;
    const fakeDb = {
      rpc: async () => ({ data: null, error: null }),
      from: () => ({
        upsert: async () => ({ error: null }),
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
      }),
    };
    const store = createTelegramStore(fakeDb, {
      submit: async (args) => {
        rpcArgs = args;
        return { data: { appeal_id: 'a1', topic_status: 'pending' }, error: null };
      },
    });
    await store.submitAppeal(
      {
        chat_id: CHAT,
        voice_slug: 'voice-abai',
        voice_topic_id: 'other',
        voice_topic_confidence: 'high',
        voice_address: 'Семей',
      },
      'текст',
    );
    assert(
      rpcArgs?.appeal.topic_source === 'model' && rpcArgs.appeal.topic_confidence === 'high',
      'model topic → topic_source model with confidence',
    );
    await store.submitAppeal({ chat_id: CHAT, voice_slug: 'voice-abai', voice_topic_id: 'x' }, '');
    assert(
      rpcArgs?.appeal.topic_source === 'resident' && rpcArgs.appeal.topic_confidence === null,
      'a topic chosen with a button stays resident',
    );
  }

  console.log('  «Верно» → photo → place');
  {
    const b = setup({ consented: true });
    b.state.intake = { ...HIGH, topicId: 'roads', address: null };
    await toFreeText(b);
    await b.send(text(102, 'Яма на дороге'));
    assert(b.last().text.includes('Место: не указано'), 'no place → «не указано»');
    await b.send(press('vf:ok'));
    assert(b.session().voice_step === 'photo', 'the topic needs a photo: photo first');
    assert(b.state.submitted.length === 0, 'nothing is sent yet');
    await b.send(photoMsg());
    assert(b.session().voice_step === 'place', 'then the place');
    await b.send(msg({ location: SEMEY }));
    assert(b.state.submitted.length === 1, 'the point sends the appeal');
    assert(
      b.state.submitted[0].voice_lat === SEMEY.latitude &&
        b.state.submitted[0].body === 'Яма на дороге' &&
        b.state.submitted[0].voice_topic_confidence === 'high',
      'with the point, the words and the model topic',
    );
    assert(b.state.appealPhotos.length === 1, 'and the photo');
  }
  {
    const b = setup({ consented: true });
    b.state.intake = { ...HIGH, address: 'у школы №3' };
    await toFreeText(b);
    await b.send(text(103, 'У школы №3 нет света'));
    assert(b.last().text.includes('Место: у школы №3'), 'the place as the resident said it');
    await b.send(press('vf:ok'));
    assert(b.session().voice_step === 'place', 'the district is unknown: asks for a point');
    const keyboard = b.last().extra?.reply_markup?.keyboard?.flat() ?? [];
    assert(
      keyboard.some((k) => k.request_location) &&
        keyboard.some((k) => k.text === VOICE_TEXTS.ru.skipPlace),
      'a point can be sent or skipped',
    );
    await b.send(msg({ text: VOICE_TEXTS.ru.skipPlace }));
    assert(
      b.state.submitted.length === 1 && b.state.submitted[0].voice_address === 'у школы №3',
      'skipping sends it with the address',
    );
  }

  console.log('  «Исправить»');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    await toFreeText(b);
    await b.send(text(104, 'Не горит фонарь у дома 5'));
    await b.send(press('vf:fix'));
    assert(b.session().voice_step === 'topic', '«Исправить» → topic buttons');
    assert(
      b.inline().some((k) => k.callback_data === 'vt:roads'),
      'the topics are offered',
    );
    assert(b.session().voice_body === 'Не горит фонарь у дома 5', 'the words are kept');
    await b.send(press('vt:roads'));
    assert(!b.session().voice_topic_confidence, 'a chosen topic is the resident’s');
    await b.send(photoMsg());
    const keyboard = b.last().extra?.reply_markup?.keyboard?.flat() ?? [];
    assert(
      keyboard.some((k) => k.text === 'Семей, ул. Абая 5'),
      'the place step offers the address from the words',
    );
    await b.send(msg({ text: 'Семей, ул. Абая 5' }));
    assert(b.session().voice_step === 'confirm', 'no second description: straight to the check');
    assert(b.last().text.includes('Не горит фонарь у дома 5'), 'with the words');
    await b.send(press('vc:send'));
    assert(
      b.state.submitted.length === 1 &&
        b.state.submitted[0].voice_topic_id === 'roads' &&
        !b.state.submitted[0].voice_topic_confidence,
      'sent with the resident’s topic',
    );
  }

  console.log('  the model is not sure of a topic it named: still the card, for an operator');
  {
    const b = setup({ consented: true });
    b.state.intake = {
      topicId: 'other',
      address: null,
      summary: 'Что-то во дворе',
      confidence: 'low',
    };
    await toFreeText(b);
    await b.send(text(105, 'во дворе что-то не так'));
    assert(b.last().text.startsWith('Я понял так:\nТема: Другое'), 'a named topic shows the card');
    assert(b.last().text.includes('Место: не указано'), 'no address → «не указано»');
    assert(b.session().voice_topic_confidence === 'low', 'the low confidence is kept');
    await b.send(press('vf:ok'));
    await b.send(msg({ message_id: 106, text: 'Семей, ул. Абая 1' }));
    assert(
      b.state.submitted.length === 1 &&
        b.state.submitted[0].voice_topic_id === 'other' &&
        b.state.submitted[0].voice_topic_confidence === 'low',
      'sent as a model topic with confidence low',
    );
  }

  console.log('  the model named no topic');
  for (const intake of [
    { topicId: null, address: null, summary: null, confidence: 'low' },
    { topicId: null, address: 'Семей', summary: 'Яма', confidence: 'high' },
    () => {
      throw new Error('model down');
    },
    'hang',
  ]) {
    const b = setup({ consented: true });
    b.state.intake = intake;
    b.state.readBudgetMs = 30;
    await toFreeText(b);
    await b.send(text(105, 'что-то непонятное'));
    assert(
      b.last().text === 'Не удалось разобрать сообщение. Выберите тему кнопкой.',
      'says it could not read it',
    );
    assert(
      b.inline().some((k) => k.callback_data === 'vt:roads'),
      'and offers the topic buttons',
    );
    assert(
      b.session().voice_step === 'topic' && b.session().voice_body === 'что-то непонятное',
      'the words become the description',
    );
  }

  console.log('  voice');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    b.state.transcript = 'Не горит фонарь';
    await toFreeText(b);
    const from = b.sent.length;
    await b.send(voiceMsg(106));
    assert(b.state.downloads.includes('voice-1'), 'the voice is downloaded');
    assert(b.state.transcribeCalls.length === 1, 'and transcribed');
    assert(b.state.uploads.length === 0, 'the audio is not stored');
    assert(said(b, from)[0] === 'Читаю ваше сообщение…', '«Читаю…» first');
    assert(b.state.intakeCalls[0]?.text === 'Не горит фонарь', 'the model reads the transcript');
    assert(b.last().text.startsWith('Я понял так:'), 'then the card');
    await b.send(press('vf:ok'));
    assert(b.state.submitted[0]?.body === 'Не горит фонарь', 'the transcript is the body');
  }
  {
    const b = setup({ consented: true });
    b.state.transcript = null;
    await toFreeText(b);
    await b.send(voiceMsg(107));
    assert(
      b.last().text === 'Не удалось распознать голос. Напишите, пожалуйста, текстом.',
      'not recognised → asks to write',
    );
    assert(b.session().voice_step === 'freetext', 'and waits for text');
    assert(b.state.intakeCalls.length === 0, 'the model is not called');
  }
  {
    const b = setup({ consented: true });
    await toFreeText(b);
    await b.send(voiceMsg(108, 61));
    assert(b.state.downloads.length === 0, 'a voice over 60 s is not downloaded');
    assert(b.last().text === FT.voiceTooLong, 'and the resident is told');
    assert(b.session().voice_step === 'freetext', 'still waiting');
  }

  console.log('  the same update again while the model thinks');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    b.state.submitResult = { appeal_id: 'appeal-1', topic_status: 'pending' };
    await toFreeText(b);
    const update = text(109, 'Не горит фонарь');
    let again = 0;
    b.state.duringIntake = async () => {
      if (again++ > 0) return;
      await b.send(update);
      await b.send(text(110, 'алло?'));
    };
    const from = b.sent.length;
    await b.send(update);
    assert(b.state.intakeCalls.length === 1, 'the model is called once');
    const cards = said(b, from).filter((t) => t.startsWith('Я понял так:'));
    assert(cards.length === 1, 'one card');
    assert(said(b, from).includes(FT.stillReading), 'another message gets «Ещё читаю…»');
    assert(
      said(b, from).filter((t) => t === 'Читаю ваше сообщение…').length === 1,
      'the repeat gets no second «Читаю…»',
    );
    b.state.duringIntake = null;
    const after = b.sent.length;
    await b.send(update);
    assert(b.sent.length === after, 'a late repeat after the card says nothing');
    assert(b.state.intakeCalls.length === 1, 'and reads nothing');
    await b.send(press('vf:ok'));
    await b.send(update);
    assert(b.state.submitted.length === 1, 'one appeal');
  }

  console.log('  the whole reading fits in the budget');
  {
    const b = setup({ consented: true });
    b.state.transcript = 'hang';
    b.state.readBudgetMs = 30;
    await toFreeText(b);
    await b.send(voiceMsg(120));
    assert(
      b.last().text === 'Не удалось распознать голос. Напишите, пожалуйста, текстом.',
      'speech to text that hangs → asks to write',
    );
    assert(b.session().voice_step === 'freetext', 'and waits for text');
  }
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    b.state.transcript = 'Не горит фонарь';
    await toFreeText(b);
    await b.send(voiceMsg(121));
    const stt = b.state.transcribeCalls[0]?.options?.timeoutMs;
    const model = b.state.intakeCalls[0]?.timeoutMs;
    assert(stt > 0 && stt <= 40_000, 'speech to text gets at most 40 s', String(stt));
    assert(model > 0 && model <= 40_000, 'the model gets what is left of 40 s', String(model));
  }

  console.log('  a reading lost with its request is read again');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    await toFreeText(b);
    // The first request said «Читаю…» and was killed before the card.
    b.state.sessions.set(CHAT, {
      ...b.session(),
      voice_step: 'freetext_wait',
      voice_message_id: 130,
      voice_wait_at: b.state.clock,
    });
    const update = text(130, 'Не горит фонарь');
    b.state.clock += 20_000;
    const from = b.sent.length;
    await b.send(update);
    assert(b.sent.length === from, 'a repeat while the reading may still run: silent');
    b.state.clock += 30_000;
    await b.send(update);
    assert(b.last().text.startsWith('Я понял так:'), 'a repeat after 45 s reads it again');
    assert(b.state.intakeCalls.length === 1, 'once');
  }

  console.log('  a late repeat after «Верно» is not taken as the address');
  {
    const b = setup({ consented: true });
    b.state.intake = { ...HIGH, topicId: 'other', address: null };
    await toFreeText(b);
    const update = text(140, 'Не горит фонарь');
    await b.send(update);
    await b.send(press('vf:ok'));
    assert(b.session().voice_step === 'place', 'asks for the place');
    await b.send(update);
    assert(b.state.submitted.length === 0, 'the repeat sends nothing');
    assert(b.session().voice_step === 'place', 'and the place is still asked');
    await b.send(msg({ message_id: 141, text: 'Семей, ул. Абая 2' }));
    assert(b.state.submitted.length === 1, 'the resident’s answer sends it');
  }

  console.log('  «Отмена» while reading stays cancelled');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    await toFreeText(b);
    b.state.duringIntake = async () => {
      await b.send(msg({ message_id: 151, text: menuLabels('ru').cancel }));
    };
    await b.send(text(150, 'Не горит фонарь'));
    assert(!b.session().voice_step, 'the draft stays cancelled');
    assert(!b.sent.some((m) => m.text.startsWith('Я понял так:')), 'no card after the cancel');
  }

  console.log('  language switch repeats the card or the waiting text');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    await toFreeText(b);
    await b.send(text(160, 'Не горит фонарь'));
    await b.send(press('lang:kk'));
    assert(
      b.last().text.startsWith('Мен былай түсіндім:'),
      'the card again, in Kazakh',
      b.last().text,
    );
    assert(b.last().text.includes('Мәні: Во дворе не горит фонарь.'), 'with the summary');
    assert(
      b.inline().some((k) => k.callback_data === 'vf:ok'),
      'and its buttons',
    );
  }
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    await toFreeText(b);
    b.state.duringIntake = async () => {
      await b.send(press('lang:kk'));
    };
    const from = b.sent.length;
    await b.send(text(161, 'Не горит фонарь'));
    assert(
      b.sent.slice(from).some((m) => m.text === FREETEXT_TEXTS.kk.reading),
      'while reading: the waiting text in Kazakh',
    );
  }

  console.log('  a typed «Пропустить» is not an address');
  {
    const b = setup({ consented: true });
    b.state.intake = { ...HIGH, address: null };
    await toFreeText(b);
    await b.send(text(170, 'Не горит фонарь'));
    await b.send(press('vf:ok'));
    await b.send(msg({ message_id: 171, text: VOICE_TEXTS.ru.skipPlace }));
    assert(b.state.submitted.length === 0, 'without an address «Пропустить» sends nothing');
    assert(b.session().voice_step === 'place' && !b.session().voice_address, 'and is no address');
    await b.send(msg({ message_id: 172, text: VOICE_TEXTS.kk.skipPlace }));
    assert(!b.session().voice_address, 'the Kazakh label neither');
  }

  console.log('  Kazakh');
  {
    const b = setup({ consented: true });
    b.state.intake = HIGH;
    b.state.submitResult = { appeal_id: 'appeal-1', topic_status: 'pending' };
    b.state.sessions.set(CHAT, { lang: 'kk' });
    await b.send(start('abai'));
    assert(
      b.inline().some((k) => k.callback_data === 'vf:start' && k.text === 'Өз сөзіңізбен жазу'),
      'the button in Kazakh',
    );
    await b.send(press('vf:start'));
    assert(b.last().text === FREETEXT_TEXTS.kk.ask, 'the question in Kazakh');
    await b.send(text(111, 'Фонарь жанбайды'));
    assert(b.state.intakeCalls[0]?.lang === 'kk', 'the model is told the language');
    assert(b.last().text.includes('Тақырып: Басқа'), 'the card in Kazakh with name_kk');
    assert(
      b.inline().some((k) => k.text === FREETEXT_TEXTS.kk.ok),
      'the card buttons in Kazakh',
    );
    await b.send(press('vf:ok'));
    assert(
      b.last().text.startsWith('Қабылданды. Нөмірі АБ-0012.'),
      'pending in Kazakh',
      b.last().text,
    );
  }

  console.log('  only the reading reaches the resident, as plain text');
  {
    const b = setup({ consented: true });
    b.state.intake = {
      ...HIGH,
      summary: 'Фонарь\u0007 не горит‮',
      address: 'ул.\u0000 Абая',
    };
    await toFreeText(b);
    await b.send(text(112, 'фонарь'));
    const card = b.last().text;
    assert(!/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/u.test(card), 'no control characters');
    assert(card.includes('Суть: Фонарь не горит'), 'the summary stays readable', card);
  }
}

console.log('every Russian text has a Kazakh one');
const stageKeys = Object.keys(STAGE_LABELS).filter((key) => !STAGE_LABELS_KK[key]);
assert(stageKeys.length === 0, 'stages: all in KZ', stageKeys.join(', '));
for (const [name, texts] of Object.entries({
  consent: CONSENT_TEXTS,
  photo: PHOTO_TEXTS,
  resident: RESIDENT_TEXTS,
  voice: VOICE_TEXTS,
  ticket: TICKET_TEXTS,
  freetext: FREETEXT_TEXTS,
})) {
  const missing = Object.keys(texts.ru).filter((key) => !(key in texts.kk));
  assert(missing.length === 0, `${name}: all keys in KZ`, missing.join(', '));
  const empty = Object.entries(texts.kk).filter(([, value]) => !String(value).trim());
  assert(empty.length === 0, `${name}: no empty KZ text`, empty.map(([k]) => k).join(', '));
  const ai = [...Object.values(texts.ru), ...Object.values(texts.kk)].filter((v) =>
    /(^|[^А-Яа-яЁё])ИИ([^А-Яа-яЁё]|$)/u.test(String(v)),
  );
  assert(ai.length === 0, `${name}: no «ИИ»`);
}
const labelKeys = Object.keys(menuLabels('ru')).filter((key) => !(key in menuLabels('kk')));
assert(labelKeys.length === 0, 'menu: all keys in KZ', labelKeys.join(', '));

console.log('site links to the bot');
assert(
  residentBotLink('voice-abai', 'cityeye_bot') === 'https://t.me/cityeye_bot?start=abai',
  'voice-abai → ?start=abai',
);
assert(
  residentBotLink('waste-konaev', 'cityeye_bot') === 'https://t.me/cityeye_bot?start=konaev',
  'waste-konaev → ?start=konaev',
);
assert(
  residentBotLink('unknown', 'cityeye_bot') === 'https://t.me/cityeye_bot',
  'unknown territory → the bot asks for one',
);
assert(residentBotLink('voice-abai', '') === null, 'no bot name → null');
assert(residentBotLink('voice-abai', undefined) === null, 'undefined bot name → null');
assert(
  parseTerritoryPayload('abai') === 'abai' && parseTerritoryPayload('konaev') === 'konaev',
  'the bot reads both payloads the site builds',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
