#!/usr/bin/env node
/** Carriers and staff in the bot: take, photo, more time, decide. Run: node scripts/testCarrierBot.mjs */
import { handleTelegramUpdate } from '../lib/telegram/bot.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const CHAT = 42;
const ME = 'user-carrier';
const TASK = '11111111-2222-4333-8444-555555555555';
const OTHER_TASK = '22222222-2222-4333-8444-555555555555';
const REQUEST = '33333333-2222-4333-8444-555555555555';
const NOW = Date.parse('2026-11-11T08:00:00Z');

function setup({ user = ME, role = 'carrier' } = {}) {
  const sent = [];
  const calls = [];
  const state = {
    session: null,
    decision: { data: { decided: true, approved: true, due_at: '2026-11-11T14:00:00Z' } },
  };
  const site = {
    code: 'S-0001',
    address: 'Шенгельды, Абая 1',
    lat: 43.9,
    lng: 77.1,
    direction_id: 'd',
  };
  const tasks = {
    [TASK]: { id: TASK, status: 'open', assignee_id: null, due_at: '2026-11-11T12:00:00Z' },
    [OTHER_TASK]: {
      id: OTHER_TASK,
      status: 'open',
      assignee_id: 'someone-else',
      due_at: '2026-11-11T12:00:00Z',
    },
  };
  const tg = {
    sendMessage: async (chatId, text, extra) => sent.push({ text, extra }),
    answerCallback: async () => {},
    clearButtons: async (chatId, messageId) => calls.push(['clear', messageId]),
    downloadFile: async () => ({ bytes: new ArrayBuffer(1), contentType: 'image/jpeg' }),
  };
  const store = {
    getSession: async () => state.session,
    saveSession: async (_c, fields) => (state.session = { ...state.session, ...fields }),
    getSite: async () => null,
    listMyAppeals: async () => [],
    chatUser: async () => user,
    taskForUser: async (taskId) =>
      tasks[taskId] ? { task: tasks[taskId], site, zone: 'Asia/Almaty', role } : null,
    listCarrierTasks: async () => ({
      tasks: [{ ...tasks[TASK], waste_sites: site }],
      zone: 'Asia/Almaty',
    }),
    takeTask: async (taskId, userId) => {
      calls.push(['take', taskId, userId]);
      return { data: { taken: true, already: false, due_at: tasks[taskId].due_at } };
    },
    uploadPhoto: async () => 'https://storage/after.jpg',
    closeTask: async (taskId, actorRole, url) => {
      calls.push(['close', taskId, actorRole, url]);
      return { data: { status: 'needs_review' } };
    },
    requestExtension: async (taskId, userId, hours, reason) => {
      calls.push(['extend', taskId, userId, hours, reason]);
      return { data: { request_id: REQUEST } };
    },
    decideExtension: async (requestId, approve, userId) => {
      calls.push(['decide', requestId, approve, userId]);
      return state.decision;
    },
  };
  const chat = { id: CHAT, type: 'private' };
  return {
    state,
    sent,
    calls,
    last: () => sent.at(-1),
    press: (data) =>
      handleTelegramUpdate(
        { callback_query: { id: 'q', data, message: { chat, message_id: 9 } } },
        { tg, store, now: () => NOW },
      ),
    say: (fields) =>
      handleTelegramUpdate({ message: { chat, ...fields } }, { tg, store, now: () => NOW }),
  };
}

console.log('who may press');
{
  const b = setup({ user: null });
  await b.press(`wt:take:${TASK}`);
  assert(
    b.last().text.includes('подключите аккаунт'),
    'a chat without an account is told to link it',
  );
  assert(b.calls.length === 0, 'and nothing changes');
}
{
  const b = setup();
  await b.press(`wt:take:${OTHER_TASK}`);
  assert(b.last().text.includes('другому перевозчику'), 'someone else’s task is refused');
  assert(!b.calls.some(([name]) => name === 'take'), 'without touching it');
}
{
  const b = setup({ role: 'inspector' });
  await b.press(`wt:take:${TASK}`);
  assert(b.last().text.includes('только перевозчик'), 'an inspector cannot take a task');
}

console.log('take');
{
  const b = setup();
  await b.press(`wt:take:${TASK}`);
  assert(b.calls[0]?.[0] === 'take' && b.calls[0][2] === ME, 'takes it as the linked account');
  assert(b.last().text.startsWith('Задание ваше. Срок: 11.11'), 'tells the deadline in local time');
}

console.log('after photo');
{
  const b = setup();
  await b.press(`wt:done:${TASK}`);
  assert(b.state.session.carrier_step === 'after_photo', 'waits for a photo');
  await b.say({ text: 'готово' });
  assert(b.last().text.includes('Пришлите фото'), 'text is not a photo');
  await b.say({ photo: [{ file_id: 'small' }, { file_id: 'big' }] });
  const close = b.calls.find(([name]) => name === 'close');
  assert(
    close?.[1] === TASK && close[2] === 'carrier' && close[3] === 'https://storage/after.jpg',
    'the photo closes the task for review',
  );
  assert(b.state.session.carrier_step === null, 'the step ends');
  assert(b.last().text.includes('на проверку'), 'says what happens next');
}
{
  const b = setup();
  await b.press(`wt:done:${TASK}`);
  await b.say({ text: '✖️ Отмена' });
  assert(b.state.session.carrier_step === null, 'cancel leaves the photo step');
  assert(!b.calls.some(([name]) => name === 'close'), 'and closes nothing');
}
{
  const b = setup();
  await b.press(`wt:done:${TASK}`);
  await b.say({ text: '/my' });
  assert(b.state.session.carrier_step === null, 'a command leaves the photo step');
}

console.log('more time');
{
  const b = setup();
  await b.press(`wt:more:${TASK}`);
  const keys = b
    .last()
    .extra.reply_markup.inline_keyboard.flat()
    .map((k) => k.callback_data);
  assert(keys.includes(`wh:6:${TASK}`) && keys.includes('wx:cancel'), 'offers hours and a way out');
  await b.press(`wh:5:${TASK}`);
  assert(b.state.session?.carrier_step == null, 'an hour count that was never offered is ignored');
  await b.press(`wh:6:${TASK}`);
  assert(b.state.session.carrier_step === 'extension_reason', 'asks why');
  await b.say({ text: 'ab' });
  assert(b.last().text.includes('Напишите причину'), 'too short a reason is refused');
  await b.say({ text: 'Сломалась машина' });
  const extend = b.calls.find(([name]) => name === 'extend');
  assert(
    extend?.[1] === TASK && extend[2] === ME && extend[3] === 6 && extend[4] === 'Сломалась машина',
    'the request carries task, account, hours and reason',
  );
  assert(b.last().text.includes('Ответ придёт сюда'), 'says the answer will come here');
}

console.log('staff decide');
{
  const b = setup({ user: 'user-akimat', role: 'akimat' });
  await b.press(`we:y:${REQUEST}`);
  const decide = b.calls.find(([name]) => name === 'decide');
  assert(
    decide?.[1] === REQUEST && decide[2] === true && decide[3] === 'user-akimat',
    'approves as the account',
  );
  assert(
    b.calls.some(([name, id]) => name === 'clear' && id === 9),
    'the buttons go away',
  );
  assert(b.last().text.includes('Срок продлён до'), 'confirms the new deadline');

  b.state.decision = { data: { decided: false, status: 'approved' } };
  await b.press(`we:n:${REQUEST}`);
  assert(b.last().text.includes('уже решили'), 'a second decision is not taken');

  b.state.decision = { error: 'Решение о продлении принимает сотрудник' };
  await b.press(`we:y:${REQUEST}`);
  assert(b.last().text.includes('сотрудник акимата'), 'a non-employee is refused');
}

console.log('/tasks');
{
  const b = setup();
  await b.say({ text: '/tasks' });
  assert(b.last().text.includes('S-0001, Шенгельды, Абая 1: до 11.11'), 'lists open tasks');
  assert(b.last().text.includes('без исполнителя'), 'marks unassigned ones');
  const keys = b.last().extra.reply_markup.inline_keyboard.flat();
  assert(
    keys.some((k) => k.callback_data === `wt:card:${TASK}`),
    'each task opens a card',
  );
  assert(
    keys.some((k) => k.url?.startsWith('https://yandex.ru/maps/?rtext=~')),
    'plus a day route',
  );
  await b.press(`wt:card:${TASK}`);
  const cardKeys = b.last().extra.reply_markup.inline_keyboard.flat();
  assert(
    cardKeys.some((k) => k.callback_data === `wt:done:${TASK}`),
    'the card has the task buttons',
  );

  const nobody = setup({ user: null });
  await nobody.say({ text: '/tasks' });
  assert(nobody.last().text.includes('подключите аккаунт'), 'an unlinked chat is told to link');
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
