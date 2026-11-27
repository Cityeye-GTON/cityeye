#!/usr/bin/env node
/** Tests for the bot conversation, deep links and stickers. Run: node scripts/testTelegramBot.mjs */
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import { readFileSync, readdirSync } from 'node:fs';
import {
  buildSiteDeepLink,
  parseSitePayload,
  parseTicketPayload,
  ticketDeepLink,
} from '../lib/telegram/deepLink.js';
import { STAGE_LABELS } from '../lib/tickets/labels.js';
import { buildStickerDocument } from '../lib/waste/stickers.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const SITE = '6aaef31d-c139-4c32-b656-51c710a7e11e';
const CHAT = 42;
const T0 = Date.parse('2026-11-05T10:00:00Z');

function setup({ failSubmit = false } = {}) {
  const sent = [];
  const state = { sessions: new Map(), watchers: [], submitted: [], clock: T0 };
  const tg = {
    sendMessage: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
    answerCallback: async () => {},
    downloadFile: async () => ({ bytes: new ArrayBuffer(1), contentType: 'image/jpeg' }),
  };
  const store = {
    getSite: async (id) => (id === SITE ? { id, address: 'ул. Абая 1' } : null),
    getSession: async (chatId) => state.sessions.get(chatId) ?? null,
    saveSession: async (chatId, fields) =>
      state.sessions.set(chatId, { ...state.sessions.get(chatId), ...fields }),
    uploadPhoto: async () => 'https://x/storage/v1/object/public/reports-images/tg-1.jpg',
    submitStatus: async (siteId, status, url) => {
      if (failSubmit) throw new Error('db down');
      state.submitted.push({ siteId, status, url });
    },
    addWatcher: async (chatId, siteId) => state.watchers.push({ chatId, siteId }),
  };
  const send = (update) => handleTelegramUpdate(update, { tg, store, now: () => state.clock });
  return { sent, state, send, store, last: () => sent.at(-1) };
}

const msg = (fields) => ({ message: { chat: { id: CHAT, type: 'private' }, ...fields } });
const start = (payload) => msg({ text: payload ? `/start ${payload}` : '/start' });
const press = (status, siteId = SITE) => ({
  callback_query: {
    id: 'q',
    data: `st:${status}:${siteId}`,
    message: { chat: { id: CHAT, type: 'private' } },
  },
});
const photo = msg({ photo: [{ file_id: 'small' }, { file_id: 'large' }] });

console.log('deep link');
assert(
  buildSiteDeepLink('cityeye_bot', SITE) === `https://t.me/cityeye_bot?start=site_${SITE}`,
  'builds a link',
);
assert(parseSitePayload(`site_${SITE}`) === SITE, 'parses a site');
assert(parseSitePayload('site_1; drop') === null, 'rejects junk');
assert(`site_${SITE}`.length <= 64, 'fits the Telegram start limit');

console.log('connecting an account');
{
  const b = setup();
  const token = 'a'.repeat(40);
  const linked = [];
  b.store.linkAccount = async (value, chatId) => {
    linked.push({ value, chatId });
    return { linked: value === token };
  };
  await b.send(start(`link_${token}`));
  assert(linked[0]?.value === token && linked[0]?.chatId === CHAT, 'passes the token and chat on');
  assert(b.last().text.startsWith('Готово'), 'says it worked');
  await b.send(start(`link_${'b'.repeat(40)}`));
  assert(b.last().text.includes('недействительна'), 'says when the link is no good');
  const before = linked.length;
  await b.send(start('link_short'));
  assert(linked.length === before, 'a malformed token never reaches the database');
}

console.log('language');
{
  const b = setup();
  const pressLanguage = (lang) => ({
    callback_query: { id: 'q', data: `lang:${lang}`, message: { chat: { id: CHAT } } },
  });
  const keys = () => b.last().extra.reply_markup.inline_keyboard.flat();

  await b.send(start(`site_${SITE}`));
  assert(b.last().text.includes('состояние'), 'starts in Russian');
  assert(
    keys().some((k) => k.text === 'Қазақша'),
    'offers Kazakh',
  );

  await b.send(pressLanguage('kk'));
  assert(b.state.sessions.get(CHAT).lang === 'kk', 'remembers the choice');
  assert(b.last().text.includes('Алаңның қазіргі жағдайы'), 'repeats the question in Kazakh');
  assert(
    keys().some((k) => k.text.includes('Таза')),
    'statuses are in Kazakh',
  );
  assert(
    keys().some((k) => k.text === 'Русский'),
    'offers Russian back',
  );
  assert(b.state.submitted.length === 0, 'switching language submits nothing');

  await b.send({
    callback_query: {
      id: 'q',
      data: `st:full:${SITE}`,
      message: { chat: { id: CHAT } },
    },
  });
  assert(b.last().text === 'Енді алаңның фотосын жіберіңіз.', 'the next step stays in Kazakh');

  await b.send(pressLanguage('xx'));
  assert(b.state.sessions.get(CHAT).lang === 'kk', 'an unknown language changes nothing');
}
{
  const b = setup();
  await b.send({
    message: {
      chat: { id: CHAT, type: 'private' },
      from: { language_code: 'kk' },
      text: `/start site_${SITE}`,
    },
  });
  assert(b.last().text.includes('Алаңның қазіргі жағдайы'), 'follows the Telegram language');
}

console.log('full conversation');
{
  const b = setup();
  await b.send(start(`site_${SITE}`));
  assert(b.last().text.includes('ул. Абая 1'), 'shows the address');
  assert(
    b
      .last()
      .extra.reply_markup.inline_keyboard.flat()
      .filter((k) => k.callback_data.startsWith('st:')).length === 3,
    'offers three statuses',
  );
  assert(
    b
      .last()
      .extra.reply_markup.inline_keyboard.flat()
      .every((k) => k.callback_data.length <= 64),
    'buttons fit the Telegram data limit',
  );
  await b.send(press('overflowing'));
  assert(b.last().text.includes('фото'), 'asks for a photo');
  assert(b.state.submitted.length === 0, 'nothing is saved before the photo');
  await b.send(photo);
  assert(b.state.submitted[0]?.status === 'overflowing', 'status saved with the photo');
  assert(b.state.watchers[0]?.siteId === SITE, 'resident waits for the "after" photo');
  assert(b.state.sessions.get(CHAT).status === null, 'conversation is reset');
}

console.log('clean status');
{
  const b = setup();
  await b.send(press('clean'));
  await b.send(photo);
  assert(b.state.submitted.length === 1 && b.state.watchers.length === 0, 'nothing to wait for');
}

console.log('order and bad input');
{
  const b = setup();
  await b.send(photo);
  assert(
    b.state.submitted.length === 0 && b.last().text.includes('QR'),
    'photo without a site is refused',
  );
  await b.send(start('site_00000000-0000-0000-0000-000000000000'));
  assert(b.last().text.includes('не найдена'), 'unknown site');
  await b.send(press('clean', '00000000-0000-0000-0000-000000000000'));
  assert(b.last().text.includes('не найдена'), 'forged button is refused');
  await b.send({ callback_query: { id: 'q', data: 'st:evil:x', message: { chat: { id: CHAT } } } });
  assert(b.state.sessions.get(CHAT)?.status == null, 'unknown status is refused');
  await b.send(msg({ text: 'привет' }));
  assert(b.last().text.includes('QR'), 'free text gets instructions');
  await b.send(start());
  assert(b.last().text.includes('QR'), '/start without a site gets instructions');
  const before = b.sent.length;
  await b.send({ message: { chat: { id: -1, type: 'group' }, text: '/start' } });
  assert(b.sent.length === before, 'groups are ignored');
}

console.log('accepts an image sent as a file, not other files');
{
  const b = setup();
  await b.send(press('full'));
  await b.send(msg({ document: { file_id: 'd', mime_type: 'application/pdf' } }));
  assert(b.state.submitted.length === 0, 'pdf is not a photo');
  await b.send(msg({ document: { file_id: 'd', mime_type: 'image/png' } }));
  assert(b.state.submitted.length === 1, 'image file counts');
}

console.log('too often');
{
  const b = setup();
  await b.send(press('full'));
  await b.send(photo);
  await b.send(press('full'));
  await b.send(photo);
  assert(b.state.submitted.length === 1, 'second report within 30 s is refused');
  b.state.clock += 31_000;
  await b.send(photo);
  assert(b.state.submitted.length === 2, 'allowed after the interval');
}

console.log('failure');
{
  const b = setup({ failSubmit: true });
  await b.send(press('full'));
  await b.send(photo);
  assert(b.last().text.includes('Не получилось'), 'person is told');
  assert(b.state.sessions.get(CHAT).status === 'full', 'status kept so a retry works');
  assert(b.state.watchers.length === 0, 'no waiting on a failed report');
}

console.log('invites');
{
  const invites = new Map([
    [
      'a'.repeat(40),
      { accepted: true, purpose: 'carrier', direction: 'Площадки', region: 'Қонаев' },
    ],
  ]);
  const connected = new Set();
  const sent = [];
  const tg = { sendMessage: async (_c, text) => sent.push(text), answerCallback: async () => {} };
  const store = {
    acceptInvite: async (token, chatId) => {
      const invite = invites.get(token);
      if (!invite) return { accepted: false };
      invites.delete(token);
      connected.add(chatId);
      return invite;
    },
    disconnectChat: async (chatId) => (connected.delete(chatId) ? 1 : 0),
    getSession: async () => null,
    getSite: async () => null,
  };
  const send = (text) =>
    handleTelegramUpdate({ message: { chat: { id: 5, type: 'private' }, text } }, { tg, store });

  await send(`/start invite_${'a'.repeat(40)}`);
  assert(connected.has(5) && sent.at(-1).includes('новые задания'), 'carrier is connected');
  assert(sent.at(-1).includes('/stop'), 'tells how to leave');
  await send(`/start invite_${'a'.repeat(40)}`);
  assert(sent.at(-1).includes('недействительна'), 'a link works once');
  await send('/start invite_short');
  assert(!sent.at(-1).includes('Готово'), 'malformed token is not accepted');
  await send('/stop');
  assert(!connected.has(5) && sent.at(-1).includes('больше не придут'), '/stop disconnects');
  await send('/stop');
  assert(sent.at(-1).includes('не подключён'), '/stop when not connected');
}

console.log('waste sites only');
{
  const { send, last, state } = setup();
  await send(start());
  const keys = last()
    .extra.reply_markup.keyboard.flat()
    .map((k) => k.text);
  assert(last().text.includes('контейнерных площадок'), 'the welcome is about sites');
  assert(
    !keys.some((k) => k.includes('Сообщить о проблеме') || k.includes('Мои обращения')),
    'no appeal buttons in the menu',
  );
  await send(start('voice_voice-abai'));
  assert(last().text.includes('контейнерных площадок'), 'an old appeal link opens the welcome');
  await send(msg({ text: '📝 Сообщить о проблеме' }));
  assert(last().text.includes('контейнерных площадок'), 'an old appeal button does too');
  await send(msg({ text: '/new' }));
  assert(!state.sessions.get(CHAT)?.voice_step, '/new starts no appeal');

  state.sessions.set(CHAT, { voice_step: 'details', voice_slug: 'voice-abai' });
  await send(msg({ text: 'текст' }));
  assert(state.sessions.get(CHAT).voice_step === null, 'an appeal left half-way is dropped');
  await send({
    callback_query: { id: 'q', data: 'vc:send', message: { chat: { id: CHAT } } },
  });
  assert(last().text.includes('контейнерных площадок'), 'an old appeal button press is answered');
  await send(msg({ text: '/help' }));
  assert(
    last().text.includes('QR-код') && last().text.includes('/tasks'),
    'help explains QR and /tasks',
  );
}

console.log('stickers');
{
  const sites = Array.from({ length: 9 }, (_, index) => ({
    id: `id-${index}`,
    code: `S-${index}`,
    address: `Адрес ${index}`,
  }));
  const doc = buildStickerDocument(sites, 'cityeye_bot');
  assert(doc.content.length === 2, '9 stickers take 2 pages');
  assert(
    doc.content[0].pageBreak === 'after' && !doc.content[1].pageBreak,
    'no trailing blank page',
  );
  const firstQr = doc.content[0].table.body[0][0].stack[1].qr;
  assert(firstQr === 'https://t.me/cityeye_bot?start=site_id-0', 'QR holds the deep link');
  assert(doc.content[1].table.body[0].length === 2, 'odd last row keeps the grid');
}

console.log('ticket subscription');
{
  const SECRET = '1a2b3c4d-0000-4000-8000-000000000000';
  const tickets = {
    AB0001: { prefix: '1a2b3c4d', code: 'АБ-0001', stage: 'assigned' },
    AB0002: { prefix: '2b3c4d5e', code: 'АБ-0002', stage: 'received', demo: true },
    AB0003: { prefix: '3c4d5e6f', code: 'АБ-0003', stage: 'resolved', canConfirm: true },
    AB0004: { prefix: '4d5e6f70', code: 'АБ-0004', stage: 'resolved', canConfirm: false },
  };
  function ticketSetup() {
    const b = setup();
    const calls = { subscribe: [], confirm: [], cleared: [] };
    const answers = new Map();
    b.store.subscribeTicket = async (code, prefix, chatId) => {
      calls.subscribe.push({ code, prefix, chatId });
      const ticket = tickets[code];
      if (!ticket || ticket.prefix !== prefix) return null;
      if (ticket.demo) return { subscribed: false, reason: 'demo' };
      return {
        subscribed: true,
        code: ticket.code,
        stage: ticket.stage,
        updated_at: null,
        can_confirm: Boolean(ticket.canConfirm),
      };
    };
    b.store.confirmTicketByChat = async (code, chatId, solved) => {
      calls.confirm.push({ code, chatId, solved });
      if (!tickets[code] || chatId !== CHAT) return { notFound: true };
      if (answers.has(code)) return { refused: 'Ответ уже принят' };
      answers.set(code, solved);
      return { data: { stage: solved ? 'resolved' : 'reopened' } };
    };
    return { ...b, calls };
  }
  const pressTicket = (data) => ({
    callback_query: {
      id: 'q',
      data,
      message: { message_id: 7, chat: { id: CHAT, type: 'private' } },
    },
  });

  assert(
    parseTicketPayload(ticketDeepLink({ code: 'АБ-0001', secret: SECRET }, 'b').split('start=')[1])
      ?.code === 'AB0001',
    'parses the link the website builds',
  );
  assert(
    JSON.stringify(parseTicketPayload('t_KN0315_ABCDEF12')) ===
      JSON.stringify({ code: 'KN0315', secretPrefix: 'abcdef12' }),
    'parses a Қонаев payload, prefix in lower case',
  );
  assert(parseTicketPayload('t_AB0001_xyz') === null, 'rejects a short prefix');
  assert(parseTicketPayload('t_AB0001_1a2b3c4d; drop') === null, 'rejects junk');

  {
    const b = ticketSetup();
    await b.send(start('t_AB0001_1a2b3c4d'));
    const call = b.calls.subscribe[0];
    assert(
      call?.code === 'AB0001' && call.prefix === '1a2b3c4d' && call.chatId === CHAT,
      'start with a ticket subscribes this chat',
    );
    assert(b.last().text.includes('АБ-0001'), 'answer names the ticket');
    assert(b.last().text.includes('Передано службе'), 'answer gives the current stage');
    assert(
      b.last().text.includes('Пришлю сообщение, когда статус изменится.'),
      'promises a message on change',
    );
  }
  {
    const b = ticketSetup();
    await b.send(start('t_AB0001_1a2b3c4d'));
    assert(!b.last().extra?.reply_markup, 'no buttons before «Решено»');
    await b.send(start('t_AB0003_3c4d5e6f'));
    assert(b.last().text.includes('Решено'), 'subscribed after «Решено»: says so');
    const keys = b.last().extra?.reply_markup?.inline_keyboard?.flat() ?? [];
    assert(
      JSON.stringify(keys) ===
        JSON.stringify([
          { text: 'Решено', callback_data: 'tc:AB0003:y' },
          { text: 'Не решено', callback_data: 'tc:AB0003:n' },
        ]),
      'subscribed after «Решено»: the same tc: buttons as the notifier',
      JSON.stringify(keys),
    );
    await b.send(start('t_AB0004_4d5e6f70'));
    assert(!b.last().extra?.reply_markup, 'already answered (can_confirm false): no buttons');
  }
  {
    const b = ticketSetup();
    await b.send(start('t_AB0001_00000000'));
    assert(b.last().text === 'Обращение не найдено. Проверьте ссылку.', 'wrong prefix: not found');
    await b.send(start('t_AB0002_2b3c4d5e'));
    assert(b.last().text === 'Это пример, подписка недоступна.', 'demo ticket is not subscribed');
    const before = b.calls.subscribe.length;
    await b.send(start('t_AB0001_xyz'));
    assert(b.calls.subscribe.length === before, 'a malformed payload never reaches the database');
  }
  {
    const b = ticketSetup();
    await b.send(pressTicket('tc:AB0001:n'));
    const call = b.calls.confirm[0];
    assert(
      call?.code === 'AB0001' && call.chatId === CHAT && call.solved === false,
      '«Не решено» calls the confirmation with this chat',
    );
    assert(b.last().text === 'Вернули в работу', '«Не решено» answer');
    await b.send(pressTicket('tc:AB0001:y'));
    assert(b.last().text === 'Ответ уже принят', 'a second answer is refused');
  }
  {
    const b = ticketSetup();
    await b.send(pressTicket('tc:AB0001:y'));
    assert(
      b.calls.confirm[0]?.solved === true && b.sent.at(-2)?.text === 'Спасибо, ответ учтён',
      '«Решено» is recorded',
    );
    assert(
      b
        .last()
        .extra?.reply_markup?.inline_keyboard?.flat()
        .some((k) => k.callback_data === 'ts:AB0001:5'),
      'then the score is asked',
    );
    await b.send(pressTicket('tc:AB0009:n'));
    assert(
      b.last().text === 'Обращение не найдено. Проверьте ссылку.',
      'unsubscribed ticket: not found',
    );
    const before = b.calls.confirm.length;
    await b.send(pressTicket('tc:AB0001:x'));
    assert(b.calls.confirm.length === before, 'a forged answer never reaches the database');
  }

  const migration = readdirSync(new URL('../supabase/migrations/', import.meta.url))
    .filter((name) => name.endsWith('_ticket_subscriptions.sql'))
    .map((name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'))
    .join('\n');
  assert(
    Object.entries(STAGE_LABELS).every(([stage, label]) =>
      migration.includes(`when '${stage}' then '${label}'`),
    ),
    'the database messages use the same stage labels',
  );
}

console.log('the live session read');
{
  // Fake stores return whatever was saved, so only the source shows what
  // getSession really reads: every field the flows read must be selected.
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const storeSource = read('../lib/server/telegramStore.js');
  const select = /async getSession\([\s\S]*?\.select\(\s*'([^']+)'/.exec(storeSource)?.[1] ?? '';
  const selected = new Set(select.split(',').map((field) => field.trim()));
  const flows = readdirSync(new URL('../lib/telegram/', import.meta.url))
    .filter((name) => name.endsWith('.js'))
    .map((name) => read(`../lib/telegram/${name}`))
    .join('\n');
  const used = new Set(
    [...`${flows}\n${storeSource}`.matchAll(/\bsession\??\.(\w+)/g)].map((match) => match[1]),
  );
  used.delete('chat_id'); // added by the flow before submitAppeal, not a column read
  const missing = [...used].filter((field) => !selected.has(field));
  assert(
    missing.length === 0,
    `getSession selects every field the flows read (${missing.join(', ')})`,
  );
}

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
