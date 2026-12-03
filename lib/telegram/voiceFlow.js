/** "Голос района" conversation: topic, then place, then what's wrong. */
import { localized } from '../i18n/messages.js';
import { BOT_TICKET_TERRITORY, PUBLIC_SITE_URL } from '../site.js';
import { stageLabel } from '../tickets/labels.js';
import { askConsent, CONSENT_VERSION } from './consent.js';
import { isKonaev, showKonaev } from './konaev.js';
import { languageRow } from './language.js';
import { mainMenu, matchButton, menuLabels } from './menu.js';
import {
  askPhoto,
  hasAttachment,
  isHeicFile,
  PHOTO_NEXT,
  PHOTO_SKIP,
  photoText,
  savePhoto,
} from './photoStep.js';

const MIN_INTERVAL_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_LIMIT = 10;
/** The «Сообщить» button under an empty «Мои обращения» (handled in residentEntry.js). */
export const MY_REPORT = 'rs:new';
const MAX_VOICE_SECONDS = 120;
const MAX_BODY_LENGTH = 4000;

const RU = {
  notFound: 'Направление не найдено. Откройте ссылку ещё раз.',
  askTopic: 'Выберите тему обращения:',
  askPlace:
    'Где это? Отправьте геолокацию кнопкой ниже или напишите адрес. Геолокация точнее: так мы заметим, если проблема общая для соседей.',
  needPlace: 'Отправьте геолокацию или напишите адрес текстом.',
  askDetails:
    'Опишите проблему текстом или голосовым сообщением, на казахском или русском. Имя и телефон указывать не нужно.',
  needDetails: 'Пришлите текст или голосовое сообщение.',
  voiceFailed: 'Не удалось распознать голос. Напишите, пожалуйста, текстом.',
  voiceTooLong: 'Голосовое слишком длинное. Запишите до 2 минут или напишите текстом.',
  restart: 'Нажмите «📝 Сообщить о проблеме», чтобы начать обращение.',
  tooOften: 'Вы только что отправляли обращение. Подождите немного и попробуйте снова.',
  accepted: 'Спасибо! Обращение принято.',
  willReply: 'Если здесь наберётся системная проблема, мы сообщим, когда её решат.',
  district: 'Район',
  sendLocation: '📍 Отправить геолокацию',
  noDetails: 'Без описания',
  joined: 'Об этой проблеме уже сообщали: обращений {n}. Ваше обращение добавлено к ней.',
  acceptedNumber: 'Обращение принято. Номер {code}.',
  statusLink: 'Статус: {url}',
  ticketWillReply: 'Пришлю сообщение, когда статус изменится.',
  dailyLimit:
    'Лимит на сегодня исчерпан: с одного чата можно отправить до 10 обращений за сутки. Попробуйте завтра.',
  myEmpty: 'Обращений пока нет.',
  myTitle: 'Ваши обращения:',
  dueLabel: 'срок',
  statusNew: 'принято',
  statusProblem: 'в общей проблеме, ждёт службы',
  statusWork: 'служба взялась',
  statusDone: 'решено',
  statusClosed: 'закрыто',
  reportButton: '📝 Сообщить',
  thanksRating: 'Спасибо, ваш ответ учтён.',
  ratingClosed: 'Оценить уже нельзя.',
  confirmTitle: 'Проверьте обращение:',
  topicLabel: 'Тема',
  placeLabel: 'Место',
  placePoint: 'точка на карте',
  detailsLabel: 'Описание',
  confirmHint: 'Если нужно, пришлите новый текст или голосовое — оно заменит описание.',
  send: '✅ Отправить',
  edit: '✏️ Изменить описание',
  cancelled: 'Обращение отменено, ничего не отправлено.',
  chooseDirection: 'Куда вы обращаетесь?',
  noVoice: 'Сейчас обращения через бот не принимаются.',
  outsidePilot:
    'Эта точка вне пилота: обращения принимаются только по области Абай. Отправьте другую точку или напишите адрес.',
  acceptedPending: 'Принято. Номер {code}. Тему проверит сотрудник.',
  acceptedPendingNoNumber: 'Принято. Тему проверит сотрудник.',
  askPoint:
    'Район по адресу не определился. Отправьте геолокацию кнопкой ниже — так точнее. Или нажмите «Пропустить».',
  skipPlace: 'Пропустить',
};

// A draft for a native speaker to review.
const KK = {
  notFound: 'Бағыт табылмады. Сілтемені қайта ашыңыз.',
  askTopic: 'Өтініш тақырыбын таңдаңыз:',
  askPlace:
    'Бұл қай жерде? Төмендегі батырмамен геолокация жіберіңіз немесе мекенжайды жазыңыз. Геолокация дәлірек: осылайша мәселенің көршілерге де ортақ екенін байқаймыз.',
  needPlace: 'Геолокация жіберіңіз немесе мекенжайды мәтінмен жазыңыз.',
  askDetails:
    'Мәселені мәтінмен немесе дауыстық хабарламамен қазақша не орысша сипаттаңыз. Аты-жөні мен телефонды көрсету қажет емес.',
  needDetails: 'Мәтін немесе дауыстық хабарлама жіберіңіз.',
  voiceFailed: 'Дауысты тану мүмкін болмады. Мәтінмен жазыңыз.',
  voiceTooLong: 'Дауыстық хабарлама тым ұзын. 2 минутқа дейін жазыңыз немесе мәтінмен жіберіңіз.',
  restart: 'Өтінішті бастау үшін «📝 Мәселе туралы хабарлау» батырмасын басыңыз.',
  tooOften: 'Сіз жаңа ғана өтініш жібердіңіз. Біраз күтіп, қайталап көріңіз.',
  accepted: 'Рахмет! Өтініш қабылданды.',
  willReply: 'Осы жерде жүйелі мәселе анықталса, ол шешілгенде хабарлаймыз.',
  district: 'Аудан',
  sendLocation: '📍 Геолокация жіберу',
  noDetails: 'Сипаттамасыз',
  joined: 'Бұл мәселе туралы бұрын да хабарлаған: өтініштер {n}. Сіздің өтінішіңіз оған қосылды.',
  acceptedNumber: 'Өтініш қабылданды. Нөмірі {code}.',
  statusLink: 'Мәртебесі: {url}',
  ticketWillReply: 'Мәртебесі өзгергенде хабарлама жіберемін.',
  dailyLimit:
    'Бүгінгі лимит таусылды: бір чаттан тәулігіне 10 өтінішке дейін жіберуге болады. Ертең қайталап көріңіз.',
  myEmpty: 'Әзірге өтініштер жоқ.',
  myTitle: 'Сіздің өтініштеріңіз:',
  dueLabel: 'мерзімі',
  statusNew: 'қабылданды',
  statusProblem: 'ортақ мәселеде, қызметті күтуде',
  statusWork: 'қызмет кірісті',
  statusDone: 'шешілді',
  statusClosed: 'жабылды',
  reportButton: '📝 Хабарлау',
  thanksRating: 'Рахмет, жауабыңыз ескерілді.',
  ratingClosed: 'Енді бағалау мүмкін емес.',
  confirmTitle: 'Өтінішті тексеріңіз:',
  topicLabel: 'Тақырып',
  placeLabel: 'Орны',
  placePoint: 'картадағы нүкте',
  detailsLabel: 'Сипаттама',
  confirmHint:
    'Қажет болса, жаңа мәтін немесе дауыстық хабарлама жіберіңіз — ол сипаттаманы ауыстырады.',
  send: '✅ Жіберу',
  edit: '✏️ Сипаттаманы өзгерту',
  cancelled: 'Өтініш болдырылмады, ештеңе жіберілген жоқ.',
  chooseDirection: 'Қайда жүгінесіз?',
  noVoice: 'Қазір бот арқылы өтініштер қабылданбайды.',
  outsidePilot:
    'Бұл нүкте пилоттан тыс: өтініштер тек Абай облысы бойынша қабылданады. Басқа нүкте жіберіңіз немесе мекенжайды жазыңыз.',
  acceptedPending: 'Қабылданды. Нөмірі {code}. Тақырыпты қызметкер тексереді.',
  acceptedPendingNoNumber: 'Қабылданды. Тақырыпты қызметкер тексереді.',
  askPoint:
    'Мекенжай бойынша аудан анықталмады. Төмендегі батырмамен геолокация жіберіңіз — бұл дәлірек. Немесе «Өткізіп жіберу» батырмасын басыңыз.',
  skipPlace: 'Өткізіп жіберу',
};

export const VOICE_TEXTS = { ru: RU, kk: KK };

const textFor = (lang) => (lang === 'kk' ? KK : RU);

/**
 * An empty draft. Steps: consent (once per chat) → topic → photo → place →
 * details → confirm. A draft in the resident's own words (freeTextFlow.js)
 * goes freetext → freetext_wait → freetext_card, then photo and place if needed.
 */
export const CLEARED = {
  voice_slug: null,
  voice_step: null,
  voice_topic_id: null,
  voice_topic_confidence: null,
  voice_summary: null,
  voice_photo_url: null,
  voice_lat: null,
  voice_lng: null,
  voice_address: null,
  voice_body: null,
};

const SKIP_DETAILS = 'vs:skip';
const SEND = 'vc:send';
const BACK = 'vc:back';
const CANCEL = 'vc:cancel';
const DIRECTION_PREFIX = 'vd:';
/** «Написать своими словами» on the topic screen (handled in freeTextFlow.js). */
export const FREE_TEXT_START = 'vf:start';
const FREE_TEXT_LABEL = { ru: 'Написать своими словами', kk: 'Өз сөзіңізбен жазу' };

/** A draft whose topic was read from the resident's words and not changed by them. */
const isModelDraft = (session) => Boolean(session?.voice_topic_confidence);

export function controlsRow(lang, { back = true } = {}) {
  const label = menuLabels(lang);
  return [
    ...(back ? [{ text: label.back, callback_data: BACK }] : []),
    { text: label.cancel, callback_data: CANCEL },
  ];
}

/** The status page of a ticket, the same link the site gives after a report. */
export function ticketStatusUrl(code, secret) {
  return `${PUBLIC_SITE_URL}/status/${encodeURIComponent(code)}?s=${secret}`;
}

const formatDate = (iso) => new Date(iso).toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty' });

/** Where an appeal without a number is: the same words as before numbers existed. */
function oldStatus(problem, TEXT) {
  if (!problem) return TEXT.statusNew;
  if (problem.status === 'resolved') {
    return `${TEXT.statusDone}${problem.resolution_note ? `: ${problem.resolution_note}` : ''}`;
  }
  if (problem.status === 'dismissed') return TEXT.statusClosed;
  return problem.in_progress_at ? TEXT.statusWork : TEXT.statusProblem;
}

/**
 * «Мои обращения»: the chat's appeals, newest first, at most 10. A numbered one
 * shows number, topic, stage and due date; one without a number (sent before
 * numbers, or the number failed) shows date, topic and where it is.
 */
export async function listMyAppeals(chatId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const appeals = await store.listMyTickets(chatId);
  if (appeals.length === 0) {
    // In Қонаев appeals go by the site's QR code: no «Сообщить» here.
    const konaev = isKonaev(await store.getSession(chatId));
    await tg.sendMessage(
      chatId,
      TEXT.myEmpty,
      konaev
        ? {}
        : {
            reply_markup: {
              inline_keyboard: [[{ text: TEXT.reportButton, callback_data: MY_REPORT }]],
            },
          },
    );
    return;
  }
  const lines = appeals.map((appeal) => {
    const topic = appeal.topic ? localized(lang, appeal.topic, 'name') : '—';
    if (!appeal.code) {
      return `• ${formatDate(appeal.created_at)} · ${topic} · ${oldStatus(appeal.problem, TEXT)}`;
    }
    const stage = appeal.stage ? stageLabel(appeal.stage, lang) : '—';
    const due = appeal.due_at ? ` · ${TEXT.dueLabel} ${formatDate(appeal.due_at)}` : '';
    return `• ${appeal.code} · ${topic} · ${stage}${due}`;
  });
  await tg.sendMessage(chatId, [TEXT.myTitle, ...lines].join('\n'));
}

const RATING = /^rate:([0-9a-f-]{36}):([yn])$/;

export function isRatingCallback(data) {
  return typeof data === 'string' && RATING.test(data);
}

export async function handleRatingCallback(query, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;
  const [, problemId, answer] = RATING.exec(query.data);
  const result = await store.rateProblem(problemId, chatId, answer === 'y');
  await tg.sendMessage(chatId, result?.rated ? TEXT.thanksRating : TEXT.ratingClosed);
}

export function isVoiceCallback(data) {
  return typeof data === 'string' && /^v[tscdp]:/.test(data);
}

/**
 * A chat that chose Қонаев gets the Қонаев screen instead of an appeal (and
 * loses any draft): it must change the territory to write to Абай.
 */
async function keepKonaev(chatId, deps, session) {
  const current = session === undefined ? await deps.store.getSession(chatId) : session;
  if (!isKonaev(current)) return false;
  if (current.voice_step) await deps.store.saveSession(chatId, CLEARED);
  await showKonaev(chatId, deps);
  return true;
}

/** "Report a problem" from the menu: straight in if there is one place to write to. */
export async function startReport(chatId, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  if (await keepKonaev(chatId, deps)) return;
  const directions = await store.listVoiceDirections();
  if (directions.length === 0) {
    await tg.sendMessage(chatId, TEXT.noVoice, { reply_markup: mainMenu(lang, true) });
    return;
  }
  if (directions.length === 1) {
    await startVoice(chatId, directions[0].slug, deps);
    return;
  }
  await tg.sendMessage(chatId, TEXT.chooseDirection, {
    reply_markup: {
      inline_keyboard: directions.map((direction) => [
        {
          text: `${localized(lang, direction, 'name')} · ${localized(lang, direction, 'region')}`,
          callback_data: `${DIRECTION_PREFIX}${direction.slug}`,
        },
      ]),
    },
  });
}

export async function cancelVoice(chatId, { tg, store, lang }) {
  await store.saveSession(chatId, CLEARED);
  await tg.sendMessage(chatId, textFor(lang).cancelled, { reply_markup: mainMenu(lang, true) });
}

export async function startVoice(chatId, slug, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  if (await keepKonaev(chatId, deps)) return;
  const topics = await store.getVoiceTopics(slug);
  if (!topics || topics.length === 0) {
    await tg.sendMessage(chatId, TEXT.notFound);
    return;
  }

  // No appeal without consent to this version of the text.
  if (!(await store.hasConsent(chatId, CONSENT_VERSION))) {
    await store.saveSession(chatId, {
      ...CLEARED,
      site_id: null,
      status: null,
      voice_slug: slug,
      voice_step: 'consent',
    });
    await askConsent(chatId, deps, [controlsRow(lang, { back: false }), languageRow(lang)]);
    return;
  }

  await store.saveSession(chatId, {
    ...CLEARED,
    site_id: null,
    status: null,
    voice_slug: slug,
    voice_step: 'topic',
  });
  await sendTopics(chatId, topics, deps, { text: TEXT.askTopic, freeText: true });
}

/**
 * The topic buttons. `freeText` puts «Написать своими словами» first; it is
 * left out when the resident's words are already in the draft.
 */
async function sendTopics(chatId, topics, { tg, lang }, { text, freeText }) {
  await tg.sendMessage(chatId, text, {
    reply_markup: {
      inline_keyboard: [
        ...(freeText
          ? [
              [
                {
                  text: FREE_TEXT_LABEL[lang === 'kk' ? 'kk' : 'ru'],
                  callback_data: FREE_TEXT_START,
                },
              ],
            ]
          : []),
        ...topics.map((topic) => [
          { text: localized(lang, topic, 'name'), callback_data: `vt:${topic.id}` },
        ]),
        controlsRow(lang, { back: false }),
        languageRow(lang),
      ],
    },
  });
}

/** The topic step of a draft that keeps what it has (the resident's words, the address). */
export async function showTopics(chatId, session, deps, text) {
  await deps.store.saveSession(chatId, {
    voice_step: 'topic',
    voice_topic_id: null,
    voice_topic_confidence: null,
  });
  const topics = (await deps.store.getVoiceTopics(session.voice_slug)) ?? [];
  await sendTopics(chatId, topics, deps, {
    text: text ?? textFor(deps.lang).askTopic,
    freeText: false,
  });
}

/** Show the whole appeal and wait for "Send": nothing is saved before that. */
async function askConfirm(chatId, session, body, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const draft = body ? String(body).trim().slice(0, MAX_BODY_LENGTH) : null;
  await store.saveSession(chatId, { voice_step: 'confirm', voice_body: draft });

  const topics = (await store.getVoiceTopics(session.voice_slug)) ?? [];
  const topic = topics.find((item) => item.id === session.voice_topic_id);
  const place =
    session.voice_lat != null
      ? [TEXT.placePoint, session.voice_address].filter(Boolean).join(', ')
      : (session.voice_address ?? '—');
  const lines = [
    TEXT.confirmTitle,
    '',
    `${TEXT.topicLabel}: ${topic ? localized(lang, topic, 'name') : '—'}`,
    `${TEXT.placeLabel}: ${place}`,
    `${TEXT.detailsLabel}: ${draft ?? TEXT.noDetails}`,
    '',
    TEXT.confirmHint,
  ];
  await tg.sendMessage(chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [{ text: TEXT.send, callback_data: SEND }],
        [{ text: TEXT.edit, callback_data: BACK }],
        controlsRow(lang, { back: false }),
      ],
    },
  });
}

async function submitDraft(chatId, session, deps) {
  const { tg, store, now, lang } = deps;
  const TEXT = textFor(lang);
  // A draft a Қонаев chat still holds (from before the territory was kept) is not sent.
  if (await keepKonaev(chatId, deps, session)) return;
  // A draft from before the consent and photo steps must pass them too.
  if (!(await store.hasConsent(chatId, CONSENT_VERSION))) {
    await startVoice(chatId, session.voice_slug, deps);
    return;
  }
  if (
    !session.voice_photo_url &&
    (await store.topicNeedsPhoto(session.voice_slug, session.voice_topic_id))
  ) {
    await askPhotoStep(chatId, session, deps);
    return;
  }
  const lastReportAt = session.last_report_at ? Date.parse(session.last_report_at) : 0;
  if (now() - lastReportAt < MIN_INTERVAL_MS) {
    await tg.sendMessage(chatId, TEXT.tooOften);
    return;
  }
  const sentToday = await store.countAppealsSince(chatId, new Date(now() - DAY_MS).toISOString());
  if (sentToday >= DAILY_LIMIT) {
    await tg.sendMessage(chatId, TEXT.dailyLimit);
    return;
  }

  const result = await store.submitAppeal({ ...session, chat_id: chatId }, session.voice_body);
  await store.saveSession(chatId, { ...CLEARED, last_report_at: new Date(now()).toISOString() });
  const appealId = result?.appeal_id ?? null;

  // The appeal is saved; the photo, the number and the subscription are extras
  // that must not lose it, so each failure is only logged.
  if (appealId && session.voice_photo_url) {
    await store
      .setAppealPhoto(appealId, session.voice_photo_url)
      .catch((error) => console.error('[telegram] appeal photo failed:', error.message));
  }
  const ticket =
    appealId && session.voice_slug === BOT_TICKET_TERRITORY
      ? await store
          .issueAppealTicket(appealId)
          .catch((error) => (console.error('[telegram] ticket failed:', error.message), null))
      : null;
  if (appealId && !ticket) console.error('[telegram] appeal has no ticket number:', appealId);
  const subscribed = ticket
    ? await store
        .subscribeTicket(ticket.code, String(ticket.secret).slice(0, 8), chatId)
        .then((answer) => answer?.subscribed === true)
        .catch(
          (error) => (console.error('[telegram] ticket subscribe failed:', error.message), false),
        )
    : false;

  const districtName = lang === 'kk' ? (result?.district_kk ?? result?.district) : result?.district;
  const district = districtName ? ` ${TEXT.district}: ${districtName}.` : '';
  // A followed ticket tells about every stage and asks «Решено?»; the old watcher
  // would say it a second time. Without the ticket, only an appeal with a point
  // can become part of a systemic problem.
  const canReply = !subscribed && Boolean(appealId) && session.voice_lat != null;
  if (canReply) await store.addVoiceWatcher(chatId, appealId);

  const reply = subscribed ? ` ${TEXT.ticketWillReply}` : canReply ? ` ${TEXT.willReply}` : '';
  const joined =
    result?.problem_id && !result.problem_created && result.problem_appeals
      ? ` ${TEXT.joined.replace('{n}', result.problem_appeals)}`
      : '';
  const head = ticket ? TEXT.acceptedNumber.replace('{code}', ticket.code) : TEXT.accepted;
  const link = ticket
    ? `\n${TEXT.statusLink.replace('{url}', ticketStatusUrl(ticket.code, ticket.secret))}`
    : '';
  // A topic read from the resident's words waits for a person: the appeal is
  // not in any problem yet, so there is no district or «joined» to tell.
  const pending = result?.topic_status === 'pending';
  const answer = pending
    ? `${ticket ? TEXT.acceptedPending.replace('{code}', ticket.code) : TEXT.acceptedPendingNoNumber}${reply}${link}`
    : `${head}${district}${joined}${reply}${link}`;
  // The main menu replaces the location keyboard; it has «Мои обращения».
  // No preview: Telegram's crawler would open the secret status link.
  await tg.sendMessage(chatId, answer, {
    reply_markup: mainMenu(lang, true),
    link_preview_options: { is_disabled: true },
  });
}

/**
 * The place step. A draft from the resident's words offers the address it
 * found there as a button.
 */
async function askPlace(chatId, { tg, store, lang }, session) {
  const TEXT = textFor(lang);
  const label = menuLabels(lang);
  const suggested = session?.voice_body && session.voice_address ? session.voice_address : null;
  await store.saveSession(chatId, {
    voice_step: 'place',
    voice_lat: null,
    voice_lng: null,
    voice_address: null,
  });
  await tg.sendMessage(chatId, TEXT.askPlace, {
    reply_markup: {
      keyboard: [
        [{ text: TEXT.sendLocation, request_location: true }],
        ...(suggested ? [[{ text: suggested }]] : []),
        [{ text: label.back }, { text: label.cancel }],
      ],
      resize_keyboard: true,
    },
  });
}

/** An address without a known district: a point is better, but it may be skipped. */
async function askPoint(chatId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const label = menuLabels(lang);
  await store.saveSession(chatId, { voice_step: 'place' });
  await tg.sendMessage(chatId, TEXT.askPoint, {
    reply_markup: {
      keyboard: [
        [{ text: TEXT.sendLocation, request_location: true }],
        [{ text: TEXT.skipPlace }],
        [{ text: label.back }, { text: label.cancel }],
      ],
      resize_keyboard: true,
    },
  });
}

const isSkipPlace = (text) => text === RU.skipPlace || text === KK.skipPlace;

/**
 * A card the resident called right: a photo if the topic needs one, a place
 * if there is no point and the address names no district, then it is sent.
 */
export async function continueModelDraft(chatId, session, deps) {
  const { store } = deps;
  if (
    !session.voice_photo_url &&
    (await store.topicNeedsPhoto(session.voice_slug, session.voice_topic_id))
  ) {
    await askPhotoStep(chatId, session, deps);
    return;
  }
  if (session.voice_lat == null) {
    if (!session.voice_address) {
      await askPlace(chatId, deps, session);
      return;
    }
    if (!(await store.addressHasDistrict(session.voice_slug, session.voice_address))) {
      await askPoint(chatId, deps);
      return;
    }
  }
  await submitDraft(chatId, session, deps);
}

/** After the photo step: the place, or the rest of a card the resident called right. */
async function afterPhoto(chatId, session, deps) {
  if (isModelDraft(session)) await continueModelDraft(chatId, session, deps);
  else await askPlace(chatId, deps, session);
}

/**
 * The photo step of the chosen topic. A photo sent before (the resident came
 * back from the place) is kept: a new one replaces it, «Дальше» goes on with it.
 */
async function askPhotoStep(chatId, session, deps, text) {
  const required = await deps.store.topicNeedsPhoto(session.voice_slug, session.voice_topic_id);
  await deps.store.saveSession(chatId, { voice_step: 'photo' });
  const attached = Boolean(session.voice_photo_url);
  await askPhoto(chatId, { required, attached, controls: controlsRow(deps.lang), text }, deps);
}

/** The question of the current step again, e.g. in the other language. False if none. */
export async function repeatVoiceStep(chatId, session, deps) {
  if (session?.voice_step === 'topic' && session.voice_body) {
    await showTopics(chatId, session, deps);
    return true;
  }
  if (session?.voice_step === 'consent' || session?.voice_step === 'topic') {
    await startVoice(chatId, session.voice_slug, deps);
    return true;
  }
  if (session?.voice_step === 'photo') {
    await askPhotoStep(chatId, session, deps);
    return true;
  }
  return false;
}

/** One step back: what was answered in the step left behind is asked again. */
async function goBack(chatId, session, deps) {
  if (session.voice_step === 'freetext' || session.voice_step === 'freetext_card') {
    await startVoice(chatId, session.voice_slug, deps);
  } else if (session.voice_step === 'photo') {
    await startVoice(chatId, session.voice_slug, deps);
  } else if (session.voice_step === 'place') {
    await askPhotoStep(chatId, session, deps);
  } else if (session.voice_step === 'details') {
    await askPlace(chatId, deps, session);
  } else if (session.voice_step === 'confirm') {
    await deps.store.saveSession(chatId, { voice_step: 'details', voice_body: null });
    await askDetails(chatId, deps);
  } else {
    await cancelVoice(chatId, deps);
  }
}

export async function handleVoiceCallback(query, deps) {
  const { tg, store } = deps;
  const TEXT = textFor(deps.lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;

  if (query.data.startsWith(DIRECTION_PREFIX)) {
    const slug = query.data.slice(DIRECTION_PREFIX.length);
    const directions = await store.listVoiceDirections();
    if (!directions.some((direction) => direction.slug === slug)) {
      await tg.sendMessage(chatId, TEXT.notFound);
      return;
    }
    await startVoice(chatId, slug, deps);
    return;
  }

  const session = await store.getSession(chatId);
  if (!session?.voice_step) {
    await tg.sendMessage(chatId, TEXT.restart, { reply_markup: mainMenu(deps.lang, true) });
    return;
  }

  if (query.data === CANCEL) {
    await cancelVoice(chatId, deps);
    return;
  }
  if (query.data === BACK) {
    await goBack(chatId, session, deps);
    return;
  }
  if (query.data === SEND) {
    if (session.voice_step !== 'confirm') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    await submitDraft(chatId, session, deps);
    return;
  }
  if (query.data === PHOTO_SKIP) {
    if (session.voice_step !== 'photo') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    if (await store.topicNeedsPhoto(session.voice_slug, session.voice_topic_id)) {
      await askPhotoStep(chatId, session, deps, photoText(deps.lang).required);
      return;
    }
    await store.saveSession(chatId, { voice_photo_url: null });
    await afterPhoto(chatId, { ...session, voice_photo_url: null }, deps);
    return;
  }
  if (query.data === PHOTO_NEXT) {
    if (session.voice_step !== 'photo') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    if (!session.voice_photo_url) {
      await askPhotoStep(chatId, session, deps);
      return;
    }
    await afterPhoto(chatId, session, deps);
    return;
  }
  if (query.data === SKIP_DETAILS) {
    if (session.voice_step !== 'details') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    await askConfirm(chatId, session, null, deps);
    return;
  }

  const topicId = query.data.slice('vt:'.length);
  if (session.voice_step !== 'topic' || !(await store.isVoiceTopic(session.voice_slug, topicId))) {
    await tg.sendMessage(chatId, TEXT.restart);
    return;
  }

  // A draft started before the consent step: consent first.
  if (!(await store.hasConsent(chatId, CONSENT_VERSION))) {
    await startVoice(chatId, session.voice_slug, deps);
    return;
  }

  // A topic chosen with a button is the resident's, even after «Исправить».
  await store.saveSession(chatId, { voice_topic_id: topicId, voice_topic_confidence: null });
  await askPhotoStep(
    chatId,
    { ...session, voice_topic_id: topicId, voice_topic_confidence: null },
    deps,
  );
}

async function askDetails(chatId, { tg, lang }) {
  const TEXT = textFor(lang);
  await tg.sendMessage(chatId, TEXT.askDetails, {
    reply_markup: {
      inline_keyboard: [[{ text: TEXT.noDetails, callback_data: SKIP_DETAILS }], controlsRow(lang)],
    },
  });
}

/** Handles a message in an active conversation. */
export async function handleVoiceMessage(message, session, deps) {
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
    await goBack(chatId, session, deps);
    return;
  }

  // The rest of an album: the first photo was taken, the others are ignored.
  if (message.media_group_id && session.voice_step !== 'photo') return;

  if (session.voice_step === 'consent') {
    await startVoice(chatId, session.voice_slug, deps);
    return;
  }

  if (session.voice_step === 'topic') {
    await tg.sendMessage(chatId, TEXT.askTopic);
    return;
  }

  if (session.voice_step === 'photo') {
    if (!hasAttachment(message)) {
      await askPhotoStep(chatId, session, deps);
      return;
    }
    if (isHeicFile(message)) {
      await askPhotoStep(chatId, session, deps, photoText(lang).asPhoto);
      return;
    }
    const photoUrl = await savePhoto(message, deps);
    if (!photoUrl) {
      await askPhotoStep(chatId, session, deps, photoText(lang).again);
      return;
    }
    await store.saveSession(chatId, { voice_photo_url: photoUrl });
    await afterPhoto(chatId, { ...session, voice_photo_url: photoUrl }, deps);
    return;
  }

  if (session.voice_step === 'place') {
    const model = isModelDraft(session);
    // «Пропустить» is a button, never an address: it skips the point only for a
    // card called right that has an address.
    if (isSkipPlace(text)) {
      if (model && session.voice_address) await submitDraft(chatId, session, deps);
      else await tg.sendMessage(chatId, TEXT.needPlace);
      return;
    }
    let place;
    if (message.location) {
      const { latitude, longitude } = message.location;
      if (!(await store.isInsideTerritory(session.voice_slug, latitude, longitude))) {
        await tg.sendMessage(chatId, TEXT.outsidePilot);
        return;
      }
      place = { voice_lat: latitude, voice_lng: longitude };
    } else if (text) {
      place = { voice_address: text };
    } else {
      await tg.sendMessage(chatId, TEXT.needPlace);
      return;
    }
    if (model) {
      await store.saveSession(chatId, place);
      await submitDraft(chatId, { ...session, ...place }, deps);
      return;
    }
    await store.saveSession(chatId, { voice_step: 'details', ...place });
    // The resident's own words are already the description.
    if (session.voice_body) {
      await askConfirm(chatId, { ...session, ...place }, session.voice_body, deps);
      return;
    }
    await askDetails(chatId, deps);
    return;
  }

  if (message.voice) {
    if (message.voice.duration > MAX_VOICE_SECONDS) {
      await tg.sendMessage(chatId, TEXT.voiceTooLong);
      return;
    }
    let transcript = '';
    try {
      const { bytes } = await tg.downloadFile(message.voice.file_id);
      transcript = await store.transcribe(bytes);
    } catch (error) {
      console.warn('[telegram] voice failed:', error.message);
    }
    if (!transcript?.trim()) {
      await tg.sendMessage(chatId, TEXT.voiceFailed);
      return;
    }
    await askConfirm(chatId, session, transcript, deps);
    return;
  }

  if (text) {
    await askConfirm(chatId, session, text, deps);
    return;
  }

  await tg.sendMessage(chatId, TEXT.needDetails);
}
