import { stageLabel } from '../tickets/labels.js';

/**
 * A resident follows one ticket in the bot: the website's «Подписаться в Telegram»
 * opens /start t_<code>_<secret prefix>, and an appeal sent in the bot is
 * followed the same way. Stage changes arrive from the database
 * (ticket_notify_changes → telegram_outbox); «Решено» / «Не решено» answer the
 * «Решено?» question, and after «Решено» the resident may score the work 1–5
 * (ts:<code>:<1..5> / ts:<code>:skip).
 */

const CALLBACK = /^tc:([A-Z]{2}\d{1,8}):([yn])$/;
const SCORE = /^ts:([A-Z]{2}\d{1,8}):([1-5]|skip)$/;

const TEXT = {
  subscribed: (code, stage) =>
    `Обращение ${code}: ${stageLabel(stage)}\nПришлю сообщение, когда статус изменится.`,
  notFound: 'Обращение не найдено. Проверьте ссылку.',
  demo: 'Это пример, подписка недоступна.',
  limit: 'Можно следить не больше чем за 20 обращениями.',
};

const RU = {
  solved: 'Спасибо, ответ учтён',
  reopened: 'Вернули в работу',
  notFound: 'Обращение не найдено. Проверьте ссылку.',
  askScore: 'Оцените, как решили проблему: от 1 (плохо) до 5 (отлично).',
  skip: 'Пропустить',
  scored: 'Спасибо за оценку!',
  skipped: 'Хорошо, без оценки.',
  rateRefused: 'Оценка возможна после ответа «Да».',
};

// A draft for a native speaker to review.
const KK = {
  solved: 'Рахмет, жауабыңыз ескерілді',
  reopened: 'Жұмысқа қайтарылды',
  notFound: 'Өтініш табылмады. Сілтемені тексеріңіз.',
  askScore: 'Мәселенің қалай шешілгенін бағалаңыз: 1-ден (нашар) 5-ке (өте жақсы) дейін.',
  skip: 'Өткізіп жіберу',
  scored: 'Бағаңызға рахмет!',
  skipped: 'Жақсы, бағасыз.',
  rateRefused: 'Бағалау «Иә» деп жауап бергеннен кейін ғана мүмкін.',
};

export const TICKET_TEXTS = { ru: RU, kk: KK };

const textFor = (lang) => (lang === 'kk' ? KK : RU);

/** АБ-0001 → AB0001: the button data is plain ASCII, as the database builds it. */
const latinCompact = (code) =>
  String(code).replace('АБ', 'AB').replace('КН', 'KN').replace('-', '');

/** The same «Решено» / «Не решено» buttons as ticket_notify_changes puts under «Решено». */
export function confirmKeyboard(code) {
  const latin = latinCompact(code);
  return {
    inline_keyboard: [
      [
        { text: 'Решено', callback_data: `tc:${latin}:y` },
        { text: 'Не решено', callback_data: `tc:${latin}:n` },
      ],
    ],
  };
}

export function isTicketCallback(data) {
  return typeof data === 'string' && (data.startsWith('tc:') || data.startsWith('ts:'));
}

/** Buttons 1–5 and «Пропустить» under the score question. */
function scoreKeyboard(latin, lang) {
  return {
    inline_keyboard: [
      ['1', '2', '3', '4', '5'].map((n) => ({ text: n, callback_data: `ts:${latin}:${n}` })),
      [{ text: textFor(lang).skip, callback_data: `ts:${latin}:skip` }],
    ],
  };
}

/** /start with a ticket: subscribe this chat and say where the ticket is now. */
export async function startTicket(chatId, ticket, { tg, store }) {
  const result = await store.subscribeTicket(ticket.code, ticket.secretPrefix, chatId);
  if (!result) {
    await tg.sendMessage(chatId, TEXT.notFound);
  } else if (!result.subscribed) {
    await tg.sendMessage(chatId, result.reason === 'demo' ? TEXT.demo : TEXT.limit);
  } else if (result.stage === 'resolved' && result.can_confirm) {
    // Subscribed after «Решено»: the notifier will not send that stage again,
    // so the question is asked here.
    await tg.sendMessage(chatId, TEXT.subscribed(result.code, result.stage), {
      reply_markup: confirmKeyboard(result.code),
    });
  } else {
    await tg.sendMessage(chatId, TEXT.subscribed(result.code, result.stage));
  }
}

async function clearButtons(chatId, query, tg) {
  if (query.message?.message_id && tg.clearButtons) {
    await tg.clearButtons(chatId, query.message.message_id).catch(() => {});
  }
}

/** A score 1–5, or «Пропустить». Pressed again, the score is simply overwritten. */
async function handleScore(chatId, query, match, { tg, store, lang }) {
  const TEXTS = textFor(lang);
  const [, latin, answer] = match;
  if (answer === 'skip') {
    await clearButtons(chatId, query, tg);
    await tg.sendMessage(chatId, TEXTS.skipped);
    return;
  }
  const result = await store.rateTicket(latin, chatId, Number(answer));
  if (result.notFound) {
    await tg.sendMessage(chatId, TEXTS.notFound);
    return;
  }
  if (result.refused) {
    // The database answers in Russian; the reason is the same in Kazakh.
    await tg.sendMessage(chatId, lang === 'kk' ? TEXTS.rateRefused : result.refused);
    return;
  }
  await clearButtons(chatId, query, tg);
  await tg.sendMessage(chatId, TEXTS.scored);
}

/**
 * «Решено» / «Не решено» under a «Решено» message, and the score buttons after
 * it. The database checks the subscription.
 */
export async function handleTicketCallback(query, deps) {
  const { tg, store, lang } = deps;
  const TEXTS = textFor(lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;
  const data = String(query.data ?? '');
  const score = SCORE.exec(data);
  if (score) {
    await handleScore(chatId, query, score, deps);
    return;
  }
  const match = CALLBACK.exec(data);
  if (!match) return;

  const result = await store.confirmTicketByChat(match[1], chatId, match[2] === 'y');
  if (result.notFound) {
    await tg.sendMessage(chatId, TEXTS.notFound);
    return;
  }
  await clearButtons(chatId, query, tg);
  // The database's own words: «Ответ уже принят», or why it cannot be answered yet.
  if (result.refused) {
    await tg.sendMessage(chatId, result.refused);
    return;
  }
  if (result.data?.stage === 'reopened') {
    await tg.sendMessage(chatId, TEXTS.reopened);
    return;
  }
  await tg.sendMessage(chatId, TEXTS.solved);
  // Only after «Да»: how well was it done? It can be skipped.
  if (match[2] === 'y') {
    await tg.sendMessage(chatId, TEXTS.askScore, { reply_markup: scoreKeyboard(match[1], lang) });
  }
}
