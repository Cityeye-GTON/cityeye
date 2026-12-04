/**
 * «Написать своими словами»: the resident writes or says the problem, the
 * words are read into a topic, a place and a one-line summary, and the bot
 * shows a card «Я понял так» to call right or fix. Nothing from the reading
 * reaches the resident except topic, place and summary, as plain text.
 *
 * The reading takes seconds (up to a minute), and Telegram may send the same
 * update again meanwhile: a message is taken for reading once
 * (store.claimFreeText), so a repeat makes no second card or appeal.
 */
import { localized } from '../i18n/messages.js';
import { CONSENT_VERSION } from './consent.js';
import { matchButton } from './menu.js';
import {
  CLEARED,
  cancelVoice,
  continueModelDraft,
  controlsRow,
  FREE_TEXT_START,
  showTopics,
  startVoice,
} from './voiceFlow.js';

const MAX_VOICE_SECONDS = 60;
const MAX_BODY_LENGTH = 4000;
// Speech to text and the model together. Telegram gives up on a webhook that
// is slow to answer and re-sends the update; well before that the resident
// gets the card or the topic buttons. (The database takes a reading back
// after 45 s: telegram_claim_freetext.)
const READ_BUDGET_MS = 40_000;

const OK = 'vf:ok';
const FIX = 'vf:fix';

export const FREETEXT_STEPS = new Set(['freetext', 'freetext_wait', 'freetext_card']);

const RU = {
  button: 'Написать своими словами',
  ask: 'Опишите проблему своими словами или отправьте голосовое.',
  reading: 'Читаю ваше сообщение…',
  stillReading: 'Ещё читаю ваше сообщение, подождите немного.',
  cardTitle: 'Я понял так:',
  topicLabel: 'Тема',
  placeLabel: 'Место',
  summaryLabel: 'Суть',
  notSet: 'не указано',
  ok: 'Верно, отправить',
  fix: 'Исправить',
  notRead: 'Не удалось разобрать сообщение. Выберите тему кнопкой.',
  voiceFailed: 'Не удалось распознать голос. Напишите, пожалуйста, текстом.',
  voiceTooLong: 'Голосовое слишком длинное. Запишите до 1 минуты или напишите текстом.',
  restart: 'Нажмите «📝 Сообщить о проблеме», чтобы начать обращение.',
};

// A draft for a native speaker to review.
const KK = {
  button: 'Өз сөзіңізбен жазу',
  ask: 'Мәселені өз сөзіңізбен сипаттаңыз немесе дауыстық хабарлама жіберіңіз.',
  reading: 'Хабарламаңызды оқып жатырмын…',
  stillReading: 'Хабарламаңызды әлі оқып жатырмын, сәл күтіңіз.',
  cardTitle: 'Мен былай түсіндім:',
  topicLabel: 'Тақырып',
  placeLabel: 'Орны',
  summaryLabel: 'Мәні',
  notSet: 'көрсетілмеген',
  ok: 'Дұрыс, жіберу',
  fix: 'Түзету',
  notRead: 'Хабарламаны түсіну мүмкін болмады. Тақырыпты батырмамен таңдаңыз.',
  voiceFailed: 'Дауысты тану мүмкін болмады. Мәтінмен жазыңыз.',
  voiceTooLong: 'Дауыстық хабарлама тым ұзын. 1 минутқа дейін жазыңыз немесе мәтінмен жіберіңіз.',
  restart: 'Өтінішті бастау үшін «📝 Мәселе туралы хабарлау» батырмасын басыңыз.',
};

export const FREETEXT_TEXTS = { ru: RU, kk: KK };

const textFor = (lang) => (lang === 'kk' ? KK : RU);

// Control, zero-width and direction-changing characters: they could hide or
// reorder text in the card.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/gu;

/** One line for the card: no hidden characters, no line breaks. */
function cleanLine(value) {
  if (typeof value !== 'string') return null;
  const line = value.replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  return line || null;
}

/** The resident's own words, kept with their line breaks. */
function cleanWords(value) {
  if (typeof value !== 'string') return null;
  const words = value.replace(HIDDEN, '').trim().slice(0, MAX_BODY_LENGTH);
  return words || null;
}

export function isFreeTextCallback(data) {
  return data === FREE_TEXT_START || data === OK || data === FIX;
}

async function askWords(chatId, { tg, lang }) {
  await tg.sendMessage(chatId, textFor(lang).ask, {
    reply_markup: { inline_keyboard: [controlsRow(lang)] },
  });
}

/**
 * The current free-text step again, e.g. in the other language: the question,
 * the waiting text, or the card. False if the chat is at none of them.
 */
export async function repeatFreeTextStep(chatId, session, deps) {
  const step = session?.voice_step;
  if (step === 'freetext') {
    await askWords(chatId, deps);
    return true;
  }
  if (step === 'freetext_wait') {
    await deps.tg.sendMessage(chatId, textFor(deps.lang).reading);
    return true;
  }
  if (step === 'freetext_card') {
    const topics = (await deps.store.getVoiceTopics(session.voice_slug)) ?? [];
    const topic = topics.find((item) => item.id === session.voice_topic_id);
    if (!topic) return false;
    await sendCard(chatId, topic, session.voice_address, session.voice_summary, deps);
    return true;
  }
  return false;
}

/** The work, or null when it fails or the time left runs out. */
async function withinBudget(work, msLeft, what) {
  if (msLeft <= 0) return null;
  let timer;
  try {
    return await Promise.race([
      work(msLeft),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), msLeft);
      }),
    ]);
  } catch (error) {
    console.warn(`[telegram] ${what} failed:`, error.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The model's reading, or null («not sure») if it fails or the time runs out. */
function readWords(words, topics, deps, msLeft) {
  if (typeof deps.suggestIntake !== 'function') return null;
  return withinBudget(
    (timeoutMs) => deps.suggestIntake({ text: words, topics, lang: deps.lang, timeoutMs }),
    msLeft,
    'reading the words',
  );
}

function transcribe(message, deps, msLeft) {
  if (typeof deps.transcribeVoice !== 'function') return null;
  return withinBudget(
    async (timeoutMs) => {
      const { bytes } = await deps.tg.downloadFile(message.voice.file_id);
      // The audio lives only in this request; only the text is kept.
      return deps.transcribeVoice(Buffer.from(bytes), 'voice.ogg', { timeoutMs });
    },
    msLeft,
    'voice',
  );
}

async function sendCard(chatId, topic, address, summary, { tg, lang }) {
  const TEXT = textFor(lang);
  const lines = [
    TEXT.cardTitle,
    `${TEXT.topicLabel}: ${localized(lang, topic, 'name')}`,
    `${TEXT.placeLabel}: ${address ?? TEXT.notSet}`,
  ];
  if (summary) lines.push(`${TEXT.summaryLabel}: ${summary}`);
  // Plain text on purpose: no parse_mode, so nothing in it is read as markup.
  await tg.sendMessage(chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [{ text: TEXT.ok, callback_data: OK }],
        [{ text: TEXT.fix, callback_data: FIX }],
        controlsRow(lang, { back: false }),
      ],
    },
  });
}

/** A message at a free-text step: text or voice, read once. */
export async function handleFreeTextMessage(message, session, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  const chatId = message.chat.id;
  const text = message.text?.trim();

  const button = matchButton(text);
  if (button === 'cancel') {
    await cancelVoice(chatId, deps);
    return;
  }
  if (button === 'back') {
    await startVoice(chatId, session.voice_slug, deps);
    return;
  }
  // The rest of an album, or a re-sent part of it: nothing to read.
  if (message.media_group_id) return;

  if (message.voice && message.voice.duration > MAX_VOICE_SECONDS) {
    await tg.sendMessage(chatId, TEXT.voiceTooLong);
    return;
  }
  if (!text && !message.voice) {
    if (session.voice_step !== 'freetext_wait') await askWords(chatId, deps);
    return;
  }

  const claim = await store.claimFreeText(chatId, message.message_id);
  if (claim === 'busy') {
    await tg.sendMessage(chatId, TEXT.stillReading);
    return;
  }
  // 'same': Telegram sent this message again; it is read (or being read) already.
  if (claim !== 'claimed') return;

  await tg.sendMessage(chatId, TEXT.reading);
  const deadline = Date.now() + (deps.readBudgetMs ?? READ_BUDGET_MS);
  const msLeft = () => deadline - Date.now();
  // Only the reading that still owns the draft may finish it: a «Отмена» (or a
  // newer reading) in the meantime wins, and this one ends without a word.
  const finish = (fields) => store.finishFreeText(chatId, message.message_id, fields);

  const words = cleanWords(message.voice ? await transcribe(message, deps, msLeft()) : text);
  if (!words) {
    if (await finish({ voice_step: 'freetext' })) await tg.sendMessage(chatId, TEXT.voiceFailed);
    return;
  }

  const topics = (await store.getVoiceTopics(session.voice_slug)) ?? [];
  const reading = await readWords(words, topics, deps, msLeft());
  // A topic from the list shows the card, sure or not: an unsure one goes to
  // an operator after sending (voice_submit_appeal keeps it pending).
  const topic = reading?.topicId ? topics.find((item) => item.id === reading.topicId) : null;
  const address = cleanLine(reading?.address)?.slice(0, 300) ?? null;

  if (!topic) {
    // No topic: the usual topic buttons, the words are the description.
    const fallback = {
      voice_step: 'topic',
      voice_topic_id: null,
      voice_topic_confidence: null,
      voice_body: words,
      voice_address: address,
      voice_lat: null,
      voice_lng: null,
      voice_photo_url: null,
      voice_summary: null,
    };
    if (await finish(fallback)) await showTopics(chatId, session, deps, TEXT.notRead);
    return;
  }

  const summary = cleanLine(reading.summary)?.slice(0, 300) ?? null;
  const card = {
    voice_step: 'freetext_card',
    voice_topic_id: topic.id,
    voice_topic_confidence: reading.confidence === 'high' ? 'high' : 'low',
    voice_body: words,
    voice_address: address,
    voice_summary: summary,
    voice_lat: null,
    voice_lng: null,
    voice_photo_url: null,
  };
  if (await finish(card)) await sendCard(chatId, topic, address, summary, deps);
}

export async function handleFreeTextCallback(query, deps) {
  const { tg, store } = deps;
  const TEXT = textFor(deps.lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;

  const session = await store.getSession(chatId);
  if (!session?.voice_slug || !session.voice_step) {
    await tg.sendMessage(chatId, TEXT.restart);
    return;
  }
  // No appeal without consent, whatever button was pressed.
  if (!(await store.hasConsent(chatId, CONSENT_VERSION))) {
    await startVoice(chatId, session.voice_slug, deps);
    return;
  }

  if (query.data === FREE_TEXT_START) {
    if (session.voice_step !== 'topic') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    await store.saveSession(chatId, {
      ...CLEARED,
      voice_slug: session.voice_slug,
      voice_step: 'freetext',
    });
    await askWords(chatId, deps);
    return;
  }

  // «Верно» and «Исправить» belong to the card on screen; an old card does nothing.
  if (session.voice_step !== 'freetext_card') {
    await tg.sendMessage(chatId, TEXT.restart);
    return;
  }
  if (query.data === FIX) {
    await showTopics(chatId, session, deps);
    return;
  }
  await continueModelDraft(chatId, session, deps);
}
