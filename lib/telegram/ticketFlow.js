import { stageLabel } from '../tickets/labels.js';

/**
 * A resident follows one ticket in the bot: the website's «Подписаться в Telegram»
 * opens /start t_<code>_<secret prefix>; stage changes arrive from the database
 * (ticket_notify_changes → telegram_outbox); «Решено» / «Не решено» answer the
 * «Решено?» question. Russian only for now.
 */

const CALLBACK = /^tc:([A-Z]{2}\d{1,8}):([yn])$/;

const TEXT = {
  subscribed: (code, stage) =>
    `Обращение ${code}: ${stageLabel(stage)}\nПришлю сообщение, когда статус изменится.`,
  notFound: 'Обращение не найдено. Проверьте ссылку.',
  demo: 'Это пример, подписка недоступна.',
  limit: 'Можно следить не больше чем за 20 обращениями.',
  solved: 'Спасибо, ответ учтён',
  reopened: 'Вернули в работу',
};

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
  return typeof data === 'string' && data.startsWith('tc:');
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

/** «Решено» / «Не решено» under a «Решено» message. The database checks the subscription. */
export async function handleTicketCallback(query, { tg, store }) {
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  const match = CALLBACK.exec(String(query.data ?? ''));
  if (!chatId || !match) return;

  const result = await store.confirmTicketByChat(match[1], chatId, match[2] === 'y');
  if (result.notFound) {
    await tg.sendMessage(chatId, TEXT.notFound);
    return;
  }
  if (query.message?.message_id && tg.clearButtons) {
    await tg.clearButtons(chatId, query.message.message_id).catch(() => {});
  }
  // The database's own words: «Ответ уже принят», or why it cannot be answered yet.
  if (result.refused) {
    await tg.sendMessage(chatId, result.refused);
    return;
  }
  await tg.sendMessage(chatId, result.data?.stage === 'reopened' ? TEXT.reopened : TEXT.solved);
}
