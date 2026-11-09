/**
 * The keyboard that always sits under the chat, so a resident never has to
 * remember a command or find a link to begin.
 */

const LABELS = {
  ru: {
    report: '📝 Сообщить о проблеме',
    my: '📋 Мои обращения',
    help: '❓ Помощь',
    lang: '🌐 Қазақша',
    back: '⬅️ Назад',
    cancel: '✖️ Отмена',
  },
  kk: {
    report: '📝 Мәселе туралы хабарлау',
    my: '📋 Менің өтініштерім',
    help: '❓ Көмек',
    lang: '🌐 Русский',
    back: '⬅️ Артқа',
    cancel: '✖️ Болдырмау',
  },
};

export function menuLabels(lang) {
  return lang === 'kk' ? LABELS.kk : LABELS.ru;
}

export function mainMenu(lang) {
  const label = menuLabels(lang);
  return {
    keyboard: [
      [{ text: label.report }, { text: label.my }],
      [{ text: label.help }, { text: label.lang }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

/**
 * Which button a message is, in either language: the keyboard on a phone may
 * still be in the language the person used before switching.
 */
export function matchButton(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  for (const labels of Object.values(LABELS)) {
    for (const [id, label] of Object.entries(labels)) {
      if (label === value) return id;
    }
  }
  return null;
}

/** Commands listed in Telegram's own menu button, per language. */
export const BOT_COMMANDS = {
  ru: [
    { command: 'new', description: 'Сообщить о проблеме' },
    { command: 'my', description: 'Мои обращения' },
    { command: 'tasks', description: 'Мои задания (для перевозчиков)' },
    { command: 'help', description: 'Как пользоваться ботом' },
    { command: 'lang', description: 'Қазақ тіліне ауысу' },
    { command: 'stop', description: 'Отключить рассылку для сотрудников' },
  ],
  kk: [
    { command: 'new', description: 'Мәселе туралы хабарлау' },
    { command: 'my', description: 'Менің өтініштерім' },
    { command: 'tasks', description: 'Менің тапсырмаларым (тасымалдаушыларға)' },
    { command: 'help', description: 'Ботты қалай пайдалану керек' },
    { command: 'lang', description: 'Орыс тіліне ауысу' },
    { command: 'stop', description: 'Қызметкерлерге арналған хабарламаны өшіру' },
  ],
};
