#!/usr/bin/env node
/**
 * One live check of the resident bot (P8, criterion 5): the real bot code and
 * the real store on the LIVE database, with a fake Telegram that only records
 * the calls. Nothing is sent to Telegram from here.
 *
 * Chat −999000001 (no such chat exists): /start abai → «Согласен» → «Другое» →
 * «Без фото» → a point in Семей → «Проверка П8» → «Отправить». Then the
 * database must hold the appeal (source telegram), an АБ-… number and this
 * chat's subscription to it. Everything is removed in `finally`.
 *
 * Why no Telegram message can come of it:
 * - a new appeal queues nothing in telegram_outbox by itself (no trigger;
 *   voice_submit_appeal only writes a log row when it makes or joins a problem);
 * - before submitting, the script stops if a real (non-demo) appeal or open
 *   problem lies within 1 km, so the appeal joins and makes no problem
 *   (the rule is 5 appeals within 300 m) and no staff alert or escalation
 *   can concern it;
 * - the subscription stores the current stage, so ticket_notify_changes
 *   (every 2 min) has nothing to say unless the stage changes; and it would
 *   only write to this made-up chat;
 * - it does not run around the daily digest and forecast (04:00–04:02 UTC);
 * - cleanup deletes any outbox row of this chat, and the run fails unless
 *   telegram_outbox got 0 rows since the start (all chats).
 *
 * Run: node --env-file=.env.local scripts/verifyResidentBotLive.mjs
 */
import { CONSENT_VERSION } from '../lib/telegram/consent.js';
import { createTelegramStore } from '../lib/server/telegramStore.js';
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import {
  admin,
  checker,
  counterOk,
  deleteAppeals,
  readCounter,
  restoreCounter,
  runSteps,
} from './ticketTestKit.mjs';

const CHAT = -999000001;
const TERRITORY = 'voice-abai';
const POINT = { latitude: 50.41, longitude: 80.23 }; // город Семей
const BODY = 'Проверка П8';
const CLEAR_KM = 1;

const { check, fail, failures } = checker();
const runStart = new Date().toISOString();
const created = { appealId: null, problemId: null, code: null, counter: null };

// Fake Telegram: any method is recorded and answers like Telegram would, nothing leaves.
const calls = [];
const tg = new Proxy(
  {},
  {
    get: (_, method) =>
      method === 'then'
        ? undefined
        : async (...args) => {
            calls.push({ method, args });
            return { message_id: calls.length };
          },
  },
);
const store = createTelegramStore();
const chat = { id: CHAT, type: 'private' };
const send = (update) => handleTelegramUpdate(update, { tg, store, voice: true });
const msg = (fields) => send({ message: { message_id: calls.length + 1, chat, ...fields } });
const press = (data) =>
  send({ callback_query: { id: `q${calls.length}`, data, message: { message_id: 1, chat } } });
const lastText = () => [...calls].reverse().find((c) => c.method === 'sendMessage')?.args[1] ?? '';
const step = async () => (await store.getSession(CHAT))?.voice_step ?? null;

async function outboxSince(chatOnly = false) {
  let query = admin
    .from('telegram_outbox')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', runStart);
  if (chatOnly) query = query.eq('chat_id', CHAT);
  const { count, error } = await query;
  if (error) throw new Error(`outbox count: ${error.message}`);
  return count;
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Stops the run before anything is written if the test could touch real data. */
async function preflight() {
  const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  if (minute >= 3 * 60 + 55 && minute <= 4 * 60 + 10) {
    throw new Error('too close to the daily digest (04:00 UTC): run later');
  }
  const p = { lat: POINT.latitude, lng: POINT.longitude };
  const box = { lat: [p.lat - 0.02, p.lat + 0.02], lng: [p.lng - 0.03, p.lng + 0.03] };
  const near = (rows, lat, lng) =>
    (rows ?? []).filter((row) => distanceKm(p, { lat: row[lat], lng: row[lng] }) <= CLEAR_KM);
  const appeals = await admin
    .from('voice_appeals')
    .select('lat,lng')
    .eq('is_demo', false)
    .gte('lat', box.lat[0])
    .lte('lat', box.lat[1])
    .gte('lng', box.lng[0])
    .lte('lng', box.lng[1]);
  if (appeals.error) throw new Error(`appeals near: ${appeals.error.message}`);
  const problems = await admin
    .from('voice_problems')
    .select('center_lat,center_lng')
    .eq('is_demo', false)
    .neq('status', 'resolved')
    .gte('center_lat', box.lat[0])
    .lte('center_lat', box.lat[1])
    .gte('center_lng', box.lng[0])
    .lte('center_lng', box.lng[1]);
  if (problems.error) throw new Error(`problems near: ${problems.error.message}`);
  const a = near(appeals.data, 'lat', 'lng').length;
  const pr = near(problems.data, 'center_lat', 'center_lng').length;
  check(a === 0 && pr === 0, `no real appeal or problem within ${CLEAR_KM} km`, `${a}/${pr}`);
  if (a || pr) throw new Error('real data near the point: stop before writing');
  const session = await store.getSession(CHAT);
  if (session) throw new Error('chat −999000001 already has a session: stop');
}

async function main() {
  console.log(`Run started: ${runStart}`);
  await preflight();
  created.counter = await readCounter(TERRITORY);
  const topics = await store.getVoiceTopics(TERRITORY);
  const other = topics?.find((topic) => topic.name === 'Другое');
  if (!check(Boolean(other), 'topic «Другое» exists')) throw new Error('no topic «Другое»');
  check(!other.photo_required, '«Другое» does not need a photo');

  console.log('\n1. The bot dialogue');
  await msg({ text: '/start abai' });
  check((await step()) === 'consent', '/start abai asks for consent first', await step());
  await press('cs:yes');
  check(await store.hasConsent(CHAT, CONSENT_VERSION), 'the consent is saved');
  check((await step()) === 'topic', 'then the topics', await step());
  await press(`vt:${other.id}`);
  check((await step()) === 'photo', '«Другое» → the photo step', await step());
  await press('vp:skip');
  check((await step()) === 'place', '«Без фото» → the place', await step());
  await msg({ location: POINT });
  check((await step()) === 'details', 'a point in Семей is inside the pilot', lastText());
  await msg({ text: BODY });
  check((await step()) === 'confirm', 'the text → the check before sending', await step());
  await press('vc:send');
  const reply = lastText();
  console.log(`  reply: ${reply.split('\n')[0]}`);

  console.log('\n2. In the database');
  const { data: owners, error: ownersError } = await admin
    .from('voice_appeal_owners')
    .select('appeal_id')
    .eq('chat_id', CHAT);
  if (ownersError) throw new Error(`owners: ${ownersError.message}`);
  created.appealId = owners?.[0]?.appeal_id ?? null;
  if (!check(owners?.length === 1, 'one appeal belongs to the chat', String(owners?.length))) {
    throw new Error('no appeal');
  }
  const { data: appeal, error: appealError } = await admin
    .from('voice_appeals')
    .select('source,body,problem_id,is_demo,photo_url')
    .eq('id', created.appealId)
    .single();
  if (appealError) throw new Error(`appeal: ${appealError.message}`);
  created.problemId = appeal.problem_id;
  check(appeal.source === 'telegram', 'source = telegram', appeal.source);
  check(appeal.body === BODY, 'the text is kept with the appeal', appeal.body);
  check(!appeal.problem_id, 'it joined no problem');
  check(!appeal.photo_url, 'no photo, as chosen');
  const { data: ticket, error: ticketError } = await admin
    .from('public_tickets')
    .select('code')
    .eq('ref_id', created.appealId)
    .maybeSingle();
  if (ticketError) throw new Error(`ticket: ${ticketError.message}`);
  created.code = ticket?.code ?? null;
  check(/^АБ-\d{4}$/.test(created.code ?? ''), `number ${created.code} is АБ-…`);
  check(reply.includes(`Номер ${created.code}`), 'the reply names the number', reply);
  const { data: subs } = await admin
    .from('ticket_subscriptions')
    .select('code')
    .eq('chat_id', CHAT);
  check(
    subs?.length === 1 && subs[0].code === created.code,
    'the chat follows its number',
    JSON.stringify(subs),
  );
  const { count: watchers } = await admin
    .from('voice_appeal_watchers')
    .select('appeal_id', { count: 'exact', head: true })
    .eq('chat_id', CHAT);
  check(watchers === 0, 'no old watcher (one «Решено?» only)', String(watchers));
  const network = calls.filter(
    (c) => !['sendMessage', 'answerCallback', 'clearButtons'].includes(c.method),
  );
  console.log(
    `  fake Telegram calls: ${calls.length} (${[...new Set(calls.map((c) => c.method))].join(', ')})`,
  );
  check(
    network.length === 0,
    'no file download or other call was needed',
    network.map((c) => c.method).join(),
  );
}

async function cleanup() {
  console.log('\n3. Cleanup');
  const ids = created.appealId ? [created.appealId] : [];
  const must = async (label, promise) => {
    const { error } = await promise;
    if (error) throw new Error(`${label}: ${error.message}`);
  };
  const errors = await runSteps([
    [
      'subscriptions',
      () => must('subscriptions', admin.from('ticket_subscriptions').delete().eq('chat_id', CHAT)),
    ],
    [
      'owners',
      () => must('owners', admin.from('voice_appeal_owners').delete().eq('chat_id', CHAT)),
    ],
    [
      'watchers',
      () => must('watchers', admin.from('voice_appeal_watchers').delete().eq('chat_id', CHAT)),
    ],
  ]);
  // Deletes the ticket and the appeal; a problem only if this appeal alone made it.
  let ownProblem = [];
  if (created.problemId) {
    const { count } = await admin
      .from('voice_appeals')
      .select('id', { count: 'exact', head: true })
      .eq('problem_id', created.problemId);
    if (count === 1) ownProblem = [created.problemId];
  }
  errors.push(...(await deleteAppeals(ids, ownProblem)));
  let counter = null;
  errors.push(
    ...(await runSteps([
      [
        'consent',
        () => must('consent', admin.from('telegram_consents').delete().eq('chat_id', CHAT)),
      ],
      [
        'session',
        () => must('session', admin.from('telegram_sessions').delete().eq('chat_id', CHAT)),
      ],
      [
        'outbox',
        async () => {
          // Counted before the delete, so a row queued and removed still fails the run.
          const queued = await outboxSince(true);
          console.log(`  telegram_outbox rows for the test chat: ${queued}`);
          check(queued === 0, 'nothing was queued for the test chat');
          await must('outbox', admin.from('telegram_outbox').delete().eq('chat_id', CHAT));
        },
      ],
      [
        'counter',
        async () => {
          if (created.counter === null) return;
          counter = await restoreCounter(TERRITORY, created.counter, created.code ? 1 : 0);
        },
      ],
    ])),
  );

  const count = async (table, column, value) => {
    if (value === null || value === undefined) return 0;
    const { count: n, error } = await admin
      .from(table)
      .select('*', { count: 'exact', head: true })
      .eq(column, value);
    if (error) throw new Error(`${table}: ${error.message}`);
    return n;
  };
  errors.push(
    ...(await runSteps([
      [
        'leftovers',
        async () => {
          const left = {
            voice_appeals: await count('voice_appeals', 'id', created.appealId),
            public_tickets: await count('public_tickets', 'ref_id', created.appealId),
            ticket_subscriptions: await count('ticket_subscriptions', 'chat_id', CHAT),
            voice_appeal_owners: await count('voice_appeal_owners', 'chat_id', CHAT),
            voice_appeal_watchers: await count('voice_appeal_watchers', 'chat_id', CHAT),
            telegram_consents: await count('telegram_consents', 'chat_id', CHAT),
            telegram_sessions: await count('telegram_sessions', 'chat_id', CHAT),
            telegram_outbox_chat: await count('telegram_outbox', 'chat_id', CHAT),
            voice_problems: await count('voice_problems', 'id', ownProblem[0] ?? null),
          };
          console.log(`  left: ${JSON.stringify(left)}`);
          check(
            Object.values(left).every((n) => n === 0),
            'nothing of the test remains (0 rows)',
          );
        },
      ],
      [
        'outbox since start',
        async () => {
          const total = await outboxSince();
          console.log(`  telegram_outbox rows since start (all chats): ${total}`);
          check(total === 0, 'no Telegram message queued during the run');
        },
      ],
    ])),
  );
  if (counter) {
    console.log(`  АБ counter: ${JSON.stringify(counter)}`);
    check(counterOk(counter), `counter: ${counter.reason}`, JSON.stringify(counter));
  }
  for (const e of errors) check(false, `cleanup step failed: ${e}`);
}

try {
  await main();
} catch (error) {
  console.log(`  ✗ ${error.message}`);
  fail();
} finally {
  await cleanup().catch((error) => {
    console.log(`  ✗ cleanup failed: ${error.message}`);
    fail();
  });
}

console.log(
  failures() ? `\n${failures()} failed` : '\nOK: resident bot live check passed, 0 rows left',
);
process.exit(failures() ? 1 : 0);
