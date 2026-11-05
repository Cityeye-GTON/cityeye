/** The bot's language: what the person chose, else what Telegram says about them. */

export const LANGUAGE_CALLBACK_PREFIX = 'lang:';

export function resolveChatLanguage(session, from) {
  if (session?.lang) return session.lang;
  return from?.language_code === 'kk' ? 'kk' : 'ru';
}

/** A keyboard row that switches to the other language, written in that language. */
export function languageRow(lang) {
  return lang === 'kk'
    ? [{ text: 'Русский', callback_data: `${LANGUAGE_CALLBACK_PREFIX}ru` }]
    : [{ text: 'Қазақша', callback_data: `${LANGUAGE_CALLBACK_PREFIX}kk` }];
}

export function parseLanguageCallback(data) {
  if (typeof data !== 'string' || !data.startsWith(LANGUAGE_CALLBACK_PREFIX)) return null;
  const lang = data.slice(LANGUAGE_CALLBACK_PREFIX.length);
  return lang === 'ru' || lang === 'kk' ? lang : null;
}
