#!/usr/bin/env node
/**
 * The resident bot: territory entry, one-time consent, the photo step and the
 * out-of-pilot place check. Fake Telegram and database: nothing is sent or
 * written anywhere. Run: node scripts/testResidentBot.mjs
 */
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import { CONSENT_TEXTS, CONSENT_VERSION } from '../lib/telegram/consent.js';
import { parseTerritoryPayload, parseVoicePayload } from '../lib/telegram/deepLink.js';
import { matchButton, menuLabels } from '../lib/telegram/menu.js';
import { MAX_PHOTO_BYTES, PHOTO_TEXTS } from '../lib/telegram/photoStep.js';
import { RESIDENT_TEXTS } from '../lib/telegram/residentEntry.js';
import { VOICE_TEXTS } from '../lib/telegram/voiceFlow.js';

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
const ALMATY = { latitude: 43.24, longitude: 76.89 };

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
    clock: T0,
  };
  const tg = {
    sendMessage: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
    answerCallback: async () => {},
    clearButtons: async (chatId, messageId) => state.cleared.push(messageId),
    downloadFile: async (fileId) => {
      state.downloads.push(fileId);
      if (downloadFails) throw new Error('telegram getFile: Bad Request');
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
      state.uploads.push({ size: bytes.byteLength, contentType });
      return `https://x/storage/v1/object/public/reports-images/tg-${state.uploads.length}.jpg`;
    },
    listVoiceDirections: async () => [{ slug: 'voice-abai', name: 'Голос района' }],
    listMyAppeals: async () => [],
    submitAppeal: async (session, body) => {
      state.submitted.push({ ...session, body });
      return { appeal_id: 'appeal-1' };
    },
    addVoiceWatcher: async () => {},
    isStaffChat: async () => Boolean(state.staff),
  };
  const send = (update) =>
    handleTelegramUpdate(update, { tg, store, now: () => state.clock, voice: true });
  const session = () => state.sessions.get(CHAT) ?? {};
  const last = () => sent.at(-1);
  const inline = (entry = last()) => entry?.extra?.reply_markup?.inline_keyboard?.flat() ?? [];
  return { sent, state, send, store, session, last, inline };
}

const chat = { id: CHAT, type: 'private' };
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
  assert(b.last().text.includes('ещё не отправляли'), '«Мои обращения» lists this chat');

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
for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']) {
  const b = setup({ consented: true });
  await toPhoto(b, 'roads');
  await b.send(msg({ document: { file_id: 'f', mime_type: mime, file_size: 100 } }));
  assert(b.state.uploads[0]?.contentType === mime, `${mime} is taken`);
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

console.log('every Russian text has a Kazakh one');
for (const [name, texts] of Object.entries({
  consent: CONSENT_TEXTS,
  photo: PHOTO_TEXTS,
  resident: RESIDENT_TEXTS,
  voice: VOICE_TEXTS,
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

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
