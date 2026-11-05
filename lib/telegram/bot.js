import { SITE_STATUSES } from '../waste/rules.js';
import { parseInvitePayload, parseSitePayload, parseVoicePayload } from './deepLink.js';
import {
  handleVoiceCallback,
  handleVoiceMessage,
  isVoiceCallback,
  startVoice,
} from './voiceFlow.js';

const MIN_REPORT_INTERVAL_MS = 30_000;
const CALLBACK_PREFIX = 'st';

const TEXT = {
  welcome: 'Отсканируйте QR-код на контейнерной площадке, чтобы сообщить о её состоянии.',
  siteNotFound: 'Площадка не найдена. Отсканируйте QR-код на площадке ещё раз.',
  askPhoto: 'Теперь пришлите фото площадки.',
  needStatus: 'Сначала отсканируйте QR-код на площадке и выберите состояние.',
  tooOften: 'Вы только что отправляли фото. Подождите немного и попробуйте снова.',
  failed: 'Не получилось сохранить. Попробуйте ещё раз чуть позже.',
  thanks: 'Спасибо! Состояние площадки обновлено.',
  thanksWatching: 'Спасибо! Когда площадку уберут, пришлём вам фото.',
  inviteInvalid: 'Ссылка недействительна: она уже использована или устарела. Попросите новую.',
  disconnected: 'Готово. Сообщения о заданиях сюда больше не придут.',
  notConnected: 'Этот чат не подключён к рассылке.',
};

function statusKeyboard(siteId) {
  return {
    inline_keyboard: Object.entries(SITE_STATUSES).map(([status, meta]) => [
      { text: meta.label, callback_data: `${CALLBACK_PREFIX}:${status}:${siteId}` },
    ]),
  };
}

function parseCallback(data) {
  const [prefix, status, siteId] = String(data ?? '').split(':');
  if (prefix !== CALLBACK_PREFIX || !Object.hasOwn(SITE_STATUSES, status) || !siteId) return null;
  return { status, siteId };
}

/** The largest size of a photo, or an image sent as a file. */
function pickPhotoFileId(message) {
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    return message.photo.at(-1).file_id;
  }
  if (message.document?.mime_type?.startsWith('image/')) return message.document.file_id;
  return null;
}

async function handleInvite(chatId, token, { tg, store }) {
  const result = await store.acceptInvite(token, chatId);
  if (!result?.accepted) {
    await tg.sendMessage(chatId, TEXT.inviteInvalid);
    return;
  }
  const where = `${result.direction} · ${result.region}`;
  await tg.sendMessage(
    chatId,
    result.purpose === 'carrier'
      ? `Готово. Сюда будут приходить новые задания на вывоз: ${where}. Отключиться можно командой /stop.`
      : `Готово. Сюда будут приходить сообщения о просроченных сроках: ${where}. Отключиться можно командой /stop.`,
  );
}

async function handleStart(chatId, payload, { tg, store }) {
  const siteId = parseSitePayload(payload);
  if (!siteId) {
    await tg.sendMessage(chatId, TEXT.welcome);
    return;
  }

  const site = await store.getSite(siteId);
  if (!site) {
    await tg.sendMessage(chatId, TEXT.siteNotFound);
    return;
  }

  await store.saveSession(chatId, { site_id: site.id, status: null, voice_step: null });
  await tg.sendMessage(chatId, `${site.address}\nКакое сейчас состояние площадки?`, {
    reply_markup: statusKeyboard(site.id),
  });
}

async function handleCallback(query, { tg, store }) {
  const chatId = query.message?.chat?.id;
  const choice = parseCallback(query.data);
  await tg.answerCallback(query.id);
  if (!chatId) return;

  if (!choice || !(await store.getSite(choice.siteId))) {
    await tg.sendMessage(chatId, TEXT.siteNotFound);
    return;
  }

  await store.saveSession(chatId, { site_id: choice.siteId, status: choice.status });
  await tg.sendMessage(chatId, TEXT.askPhoto);
}

async function handlePhoto(chatId, fileId, { tg, store, now }) {
  const session = await store.getSession(chatId);
  if (!session?.site_id || !session.status) {
    await tg.sendMessage(chatId, TEXT.needStatus);
    return;
  }

  const lastReportAt = session.last_report_at ? Date.parse(session.last_report_at) : 0;
  if (now() - lastReportAt < MIN_REPORT_INTERVAL_MS) {
    await tg.sendMessage(chatId, TEXT.tooOften);
    return;
  }

  const { bytes, contentType } = await tg.downloadFile(fileId);
  const photoUrl = await store.uploadPhoto(bytes, contentType);
  await store.submitStatus(session.site_id, session.status, photoUrl);

  const watching = session.status !== 'clean';
  if (watching) await store.addWatcher(chatId, session.site_id);
  await store.saveSession(chatId, {
    site_id: null,
    status: null,
    last_report_at: new Date(now()).toISOString(),
  });

  await tg.sendMessage(chatId, watching ? TEXT.thanksWatching : TEXT.thanks);
}

/**
 * Handle one Telegram update. Dependencies are passed in so the conversation
 * can be tested without Telegram or a database.
 *
 * Never throws for a bad conversation: Telegram re-sends failed updates, so an
 * error here tells the person what happened and ends the update.
 *
 * @param {object} update
 * @param {{ tg: object, store: object, now?: () => number }} deps
 */
export async function handleTelegramUpdate(update, { tg, store, now = Date.now }) {
  const deps = { tg, store, now };
  const message = update?.message;
  const chatId = message?.chat?.id ?? update?.callback_query?.message?.chat?.id;

  try {
    if (update?.callback_query) {
      if (isVoiceCallback(update.callback_query.data)) {
        await handleVoiceCallback(update.callback_query, deps);
      } else {
        await handleCallback(update.callback_query, deps);
      }
      return;
    }
    if (!message || message.chat?.type !== 'private') return;

    // A new link always starts over, whatever was in progress.
    const start = /^\/start(?:\s+(\S+))?/.exec(message.text ?? '');
    if (start) {
      const inviteToken = parseInvitePayload(start[1]);
      const voiceSlug = parseVoicePayload(start[1]);
      if (inviteToken) await handleInvite(chatId, inviteToken, deps);
      else if (voiceSlug) await startVoice(chatId, voiceSlug, deps);
      else await handleStart(chatId, start[1], deps);
      return;
    }

    if (/^\/stop\b/.test(message.text ?? '')) {
      const removed = await store.disconnectChat(chatId);
      await tg.sendMessage(chatId, removed > 0 ? TEXT.disconnected : TEXT.notConnected);
      return;
    }

    const session = await store.getSession(chatId);
    if (session?.voice_step) {
      await handleVoiceMessage(message, session, deps);
      return;
    }

    const fileId = pickPhotoFileId(message);
    if (fileId) {
      await handlePhoto(chatId, fileId, deps);
      return;
    }

    await tg.sendMessage(chatId, TEXT.welcome);
  } catch (error) {
    console.error('[telegram] update failed:', error.message);
    if (chatId) await tg.sendMessage(chatId, TEXT.failed).catch(() => {});
  }
}
