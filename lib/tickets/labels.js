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

export function stageLabel(stage) {
  return STAGE_LABELS[stage] ?? stage;
}
