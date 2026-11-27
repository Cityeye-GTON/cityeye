/**
 * Names of a ticket's stages, shown to residents on the status page and in the bot.
 * The database writes the same names into Telegram messages
 * (ticket_stage_label in the ticket_subscriptions migration); a test keeps them equal.
 */
export const STAGE_LABELS = {
  received: 'Принято',
  grouped: 'Объединено в проблему',
  assigned: 'Передано службе',
  in_progress: 'В работе',
  resolved: 'Решено',
  closed: 'Закрыто без работ',
  reopened: 'Возвращено в работу',
};

/** The same stages in Kazakh, for the bot (a draft for a native speaker to review). */
export const STAGE_LABELS_KK = {
  received: 'Қабылданды',
  grouped: 'Мәселеге біріктірілді',
  assigned: 'Қызметке берілді',
  in_progress: 'Жұмыста',
  resolved: 'Шешілді',
  closed: 'Жұмыссыз жабылды',
  reopened: 'Жұмысқа қайтарылды',
};

export function stageLabel(stage, lang = 'ru') {
  return (lang === 'kk' ? STAGE_LABELS_KK : STAGE_LABELS)[stage] ?? stage;
}
