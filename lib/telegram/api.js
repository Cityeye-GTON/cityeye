const API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 20_000;
const LONG_POLL_SECONDS = 10;

/**
 * Minimal Telegram Bot API client. URLs contain the token, so errors never
 * include them.
 */
export function createTelegramClient(token) {
  async function call(method, body) {
    const res = await fetch(`${API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => null);
    if (!data?.ok) {
      throw new Error(`telegram ${method}: ${data?.description ?? `HTTP ${res.status}`}`);
    }
    return data.result;
  }

  return {
    sendMessage: (chatId, text, extra = {}) =>
      call('sendMessage', { chat_id: chatId, text, ...extra }),
    sendPhoto: (chatId, photo, caption, extra = {}) =>
      call('sendPhoto', { chat_id: chatId, photo, caption, ...extra }),
    clearButtons: (chatId, messageId) =>
      call('editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: [] },
      }),
    answerCallback: (id) => call('answerCallbackQuery', { callback_query_id: id }),
    setMyCommands: (commands, languageCode) =>
      call('setMyCommands', {
        commands,
        ...(languageCode ? { language_code: languageCode } : {}),
      }),
    getUpdates: (offset) =>
      call('getUpdates', {
        offset,
        timeout: LONG_POLL_SECONDS,
        allowed_updates: ['message', 'callback_query'],
      }),

    async downloadFile(fileId) {
      const file = await call('getFile', { file_id: fileId });
      const res = await fetch(`${API_BASE}/file/bot${token}/${file.file_path}`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`telegram file download: HTTP ${res.status}`);
      return {
        bytes: await res.arrayBuffer(),
        contentType: res.headers.get('content-type') ?? 'image/jpeg',
      };
    },
  };
}
