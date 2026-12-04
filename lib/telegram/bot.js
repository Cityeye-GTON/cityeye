import { localized } from '../i18n/messages.js';
import { SITE_STATUSES } from '../waste/rules.js';
import {
  parseAccountPayload,
  parseInvitePayload,
  parseSitePayload,
  parseTerritoryPayload,
  parseTicketPayload,
  parseVoicePayload,
} from './deepLink.js';
import {
  FREETEXT_STEPS,
  handleFreeTextCallback,
  handleFreeTextMessage,
  isFreeTextCallback,
  repeatFreeTextStep,
} from './freeTextFlow.js';
import { handleTicketCallback, isTicketCallback, startTicket } from './ticketFlow.js';
import {
  cancelVoice,
  handleRatingCallback,
  handleVoiceCallback,
  isRatingCallback,
  listMyAppeals,
  handleVoiceMessage,
  isVoiceCallback,
  repeatVoiceStep,
  startReport,
} from './voiceFlow.js';
import {
  askTerritory,
  enterTerritory,
  handleResidentCallback,
  isResidentCallback,
  startVoiceLink,
} from './residentEntry.js';
import { mainMenu, matchButton } from './menu.js';
import {
  cancelCarrierStep,
  handleCarrierCallback,
  handleCarrierMessage,
  isCarrierCallback,
  listCarrierTasks,
} from './carrierFlow.js';
import { languageRow, parseLanguageCallback, resolveChatLanguage } from './language.js';

const MIN_REPORT_INTERVAL_MS = 30_000;
const CALLBACK_PREFIX = 'st';

const RU = {
  welcome:
    'Здравствуйте! Это бот CityEye для контейнерных площадок. Отсканируйте QR-код на площадке, выберите её состояние и пришлите фото. Когда площадку уберут, пришлём вам фото.',
  help: [
    'Как сообщить о площадке:',
    '',
    '1. Отсканируйте QR-код на табличке площадки камерой телефона.',
    '2. Выберите состояние: 🟢 чисто, 🟡 заполнена, 🔴 переполнена.',
    '3. Пришлите фото площадки.',
    '',
    'Если площадка переполнена, перевозчик получит задание, а вы — фото после уборки.',
    'Имя и телефон указывать не нужно.',
    '',
    'Перевозчикам: ваши задания — команда /tasks.',
  ].join('\n'),
  voiceWelcome:
    'Здравствуйте! Это бот CityEye. Здесь можно сообщить о проблеме в районе, а о состоянии контейнерной площадки — отсканировав QR-код на ней. Выберите действие кнопками внизу.',
  voiceHelp: [
    'Что умеет бот:',
    '',
    '📝 Сообщить о проблеме — тема, фото, место, описание текстом или голосом. Перед отправкой покажем, что получилось.',
    '📋 Мои обращения — что стало с вашими обращениями.',
    '🗑 Контейнерная площадка — отсканируйте QR-код на площадке и выберите её состояние.',
    '🗺 Сменить территорию — область Абай или Қонаев.',
    '',
    'Имя и телефон указывать не нужно.',
    '',
    'Перевозчикам: ваши задания — команда /tasks.',
  ].join('\n'),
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
  askStatus: 'Какое сейчас состояние площадки?',
  languageSet: 'Язык переключён.',
  accountLinked:
    'Готово. Сюда будут приходить ваши задания, напоминания о сроках и утренняя сводка. Отключиться можно командой /stop.',
  invitedCarrier: (where) =>
    `Готово. Сюда будут приходить новые задания на вывоз: ${where}. Отключиться можно командой /stop.`,
  invitedEscalation: (where) =>
    `Готово. Сюда будут приходить сообщения о просроченных сроках: ${where}. Отключиться можно командой /stop.`,
};

// A draft for a native speaker to review.
const KK = {
  welcome:
    'Сәлеметсіз бе! Бұл контейнер алаңдарына арналған CityEye боты. Алаңдағы QR-кодты сканерлеп, оның жағдайын таңдаңыз және фото жіберіңіз. Алаң тазаланғанда, сізге фотосын жібереміз.',
  help: [
    'Алаң туралы қалай хабарлау керек:',
    '',
    '1. Алаң тақтайшасындағы QR-кодты телефон камерасымен сканерлеңіз.',
    '2. Жағдайын таңдаңыз: 🟢 таза, 🟡 толы, 🔴 толып кеткен.',
    '3. Алаңның фотосын жіберіңіз.',
    '',
    'Алаң толып кетсе, тасымалдаушы тапсырма алады, ал сіз тазаланғаннан кейінгі фотосын аласыз.',
    'Аты-жөні мен телефонды көрсету қажет емес.',
    '',
    'Тасымалдаушыларға: тапсырмаларыңыз — /tasks командасы.',
  ].join('\n'),
  voiceWelcome:
    'Сәлеметсіз бе! Бұл CityEye боты. Мұнда аудандағы мәселе туралы, ал контейнер алаңының жағдайы туралы — ондағы QR-кодты сканерлеп хабарлауға болады. Төмендегі батырмалармен әрекетті таңдаңыз.',
  voiceHelp: [
    'Бот не істей алады:',
    '',
    '📝 Мәселе туралы хабарлау — тақырып, фото, орын, мәтінмен немесе дауыспен сипаттама. Жіберер алдында не шыққанын көрсетеміз.',
    '📋 Менің өтініштерім — өтініштеріңіздің жайы.',
    '🗑 Контейнер алаңы — алаңдағы QR-кодты сканерлеп, оның жағдайын таңдаңыз.',
    '🗺 Аумақты ауыстыру — Абай облысы немесе Қонаев.',
    '',
    'Аты-жөні мен телефонды көрсету қажет емес.',
    '',
    'Тасымалдаушыларға: тапсырмаларыңыз — /tasks командасы.',
  ].join('\n'),
  siteNotFound: 'Алаң табылмады. Алаңдағы QR-кодты қайта сканерлеңіз.',
  askPhoto: 'Енді алаңның фотосын жіберіңіз.',
  needStatus: 'Алдымен алаңдағы QR-кодты сканерлеп, жағдайын таңдаңыз.',
  tooOften: 'Сіз жаңа ғана фото жібердіңіз. Біраз күтіп, қайталап көріңіз.',
  failed: 'Сақтау мүмкін болмады. Сәл кейінірек қайталап көріңіз.',
  thanks: 'Рахмет! Алаңның жағдайы жаңартылды.',
  thanksWatching: 'Рахмет! Алаң тазаланған кезде сізге фотосын жібереміз.',
  inviteInvalid: 'Сілтеме жарамсыз: ол пайдаланылған немесе мерзімі өткен. Жаңасын сұраңыз.',
  disconnected: 'Дайын. Тапсырмалар туралы хабарламалар енді бұл жерге келмейді.',
  notConnected: 'Бұл чат таратылымға қосылмаған.',
  askStatus: 'Алаңның қазіргі жағдайы қандай?',
  languageSet: 'Тіл ауыстырылды.',
  accountLinked:
    'Дайын. Сіздің тапсырмаларыңыз, мерзім туралы еске салулар және таңғы жиынтық осында келеді. Ажырату үшін /stop командасын жіберіңіз.',
  invitedCarrier: (where) =>
    `Дайын. Әкету бойынша жаңа тапсырмалар осында келеді: ${where}. Ажырату үшін /stop командасын жіберіңіз.`,
  invitedEscalation: (where) =>
    `Дайын. Мерзімі өткендер туралы хабарламалар осында келеді: ${where}. Ажырату үшін /stop командасын жіберіңіз.`,
};

const textFor = (lang) => (lang === 'kk' ? KK : RU);

const STATUS_MARKS = { clean: '🟢', full: '🟡', overflowing: '🔴' };

function statusKeyboard(siteId, lang) {
  return {
    inline_keyboard: [
      ...Object.entries(SITE_STATUSES).map(([status, meta]) => [
        {
          text: `${STATUS_MARKS[status] ?? ''} ${localized(lang, meta)}`.trim(),
          callback_data: `${CALLBACK_PREFIX}:${status}:${siteId}`,
        },
      ]),
      languageRow(lang),
    ],
  };
}

function sendWelcome(chatId, { tg, lang, voice }) {
  const TEXT = textFor(lang);
  return tg.sendMessage(chatId, voice ? TEXT.voiceWelcome : TEXT.welcome, {
    reply_markup: mainMenu(lang, voice),
  });
}

/**
 * Staff and carriers (a linked account or an invite) keep the waste-site bot
 * they had before residents' appeals were switched on.
 */
async function residentView(chatId, { store, voice }) {
  if (!voice) return false;
  return !(await store.isStaffChat(chatId));
}

async function sendHelp(chatId, deps) {
  const { tg, lang } = deps;
  const TEXT = textFor(lang);
  const voice = await residentView(chatId, deps);
  return tg.sendMessage(chatId, voice ? TEXT.voiceHelp : TEXT.help, {
    reply_markup: mainMenu(lang, voice),
  });
}

/** Switch to the other language and put the menu in it at once. */
async function toggleLanguage(chatId, { tg, store, lang, voice }) {
  const next = lang === 'kk' ? 'ru' : 'kk';
  await store.saveSession(chatId, { lang: next });
  await tg.sendMessage(chatId, textFor(next).languageSet, {
    reply_markup: mainMenu(next, voice),
  });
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

async function handleAccountLink(chatId, token, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const result = await store.linkAccount(token, chatId);
  await tg.sendMessage(chatId, result?.linked ? TEXT.accountLinked : TEXT.inviteInvalid);
}

async function handleInvite(chatId, token, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const result = await store.acceptInvite(token, chatId);
  if (!result?.accepted) {
    await tg.sendMessage(chatId, TEXT.inviteInvalid);
    return;
  }
  const where = `${result.direction} · ${result.region}`;
  await tg.sendMessage(
    chatId,
    result.purpose === 'carrier' ? TEXT.invitedCarrier(where) : TEXT.invitedEscalation(where),
  );
}

async function askSiteStatus(chatId, site, { tg, lang }) {
  await tg.sendMessage(chatId, `${site.address}\n${textFor(lang).askStatus}`, {
    reply_markup: statusKeyboard(site.id, lang),
  });
}

async function handleStart(chatId, payload, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  const siteId = parseSitePayload(payload);
  if (!siteId) {
    const resident = await residentView(chatId, deps);
    await sendWelcome(chatId, { ...deps, voice: resident });
    // Without a link (or with an unknown one) a resident picks the territory.
    if (resident) await askTerritory(chatId, deps);
    return;
  }

  const site = await store.getSite(siteId);
  if (!site) {
    await tg.sendMessage(chatId, TEXT.siteNotFound);
    return;
  }

  await store.saveSession(chatId, { site_id: site.id, status: null, voice_step: null });
  await askSiteStatus(chatId, site, deps);
}

/** Save the choice and repeat the current question in the new language. */
async function handleLanguage(query, lang, deps) {
  const { tg, store } = deps;
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;

  await store.saveSession(chatId, { lang });
  const next = { ...deps, lang };
  const session = await store.getSession(chatId);

  if (deps.voice && (await repeatVoiceStep(chatId, session, next))) return;
  if (deps.voice && (await repeatFreeTextStep(chatId, session, next))) return;
  const site = session?.site_id && !session.status ? await store.getSite(session.site_id) : null;
  if (site) {
    await askSiteStatus(chatId, site, next);
  } else if (session?.voice_step || session?.status) {
    await tg.sendMessage(chatId, textFor(lang).languageSet);
  } else {
    await sendWelcome(chatId, next);
  }
}

async function handleCallback(query, { tg, store, lang }) {
  const TEXT = textFor(lang);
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

async function handlePhoto(chatId, fileId, { tg, store, now, lang, voice }) {
  const TEXT = textFor(lang);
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

  await tg.sendMessage(chatId, watching ? TEXT.thanksWatching : TEXT.thanks, {
    reply_markup: mainMenu(lang, voice),
  });
}

/**
 * Handle one Telegram update. Dependencies are passed in so the conversation
 * can be tested without Telegram or a database.
 *
 * Never throws for a bad conversation: Telegram re-sends failed updates, so an
 * error here tells the person what happened and ends the update.
 *
 * @param {object} update
 * `voice: true` (the webhook) adds residents' appeals: territory entry
 * (?start=abai / konaev), consent, «Голос района» appeals with a photo, /my and
 * ratings. Without it the bot serves waste sites only.
 *
 * `suggestIntake` and `transcribeVoice` (lib/server/voiceIntake.js) read a
 * resident's own words («Написать своими словами»); without them that path
 * falls back to the topic buttons.
 *
 * @param {{ tg: object, store: object, now?: () => number, voice?: boolean,
 *   suggestIntake?: Function, transcribeVoice?: Function }} deps
 */
export async function handleTelegramUpdate(
  update,
  { tg, store, now = Date.now, voice = false, suggestIntake, transcribeVoice },
) {
  const message = update?.message;
  const query = update?.callback_query;
  const chatId = message?.chat?.id ?? query?.message?.chat?.id;
  let lang = 'ru';

  try {
    if (!query && (!message || message.chat?.type !== 'private')) return;

    let session = chatId ? await store.getSession(chatId) : null;
    lang = resolveChatLanguage(session, message?.from ?? query?.from);
    const deps = { tg, store, now, lang, voice, suggestIntake, transcribeVoice };

    // An appeal started before the bot became waste-only is dropped quietly.
    if (!voice && session?.voice_step) {
      await store.saveSession(chatId, { voice_step: null });
      session = { ...session, voice_step: null };
    }

    if (query) {
      const nextLanguage = parseLanguageCallback(query.data);
      if (nextLanguage) {
        await handleLanguage(query, nextLanguage, deps);
      } else if (isTicketCallback(query.data)) {
        await handleTicketCallback(query, deps);
      } else if (isCarrierCallback(query.data)) {
        await handleCarrierCallback(query, deps);
      } else if (isResidentCallback(query.data) && voice) {
        await handleResidentCallback(query, deps);
      } else if (isResidentCallback(query.data)) {
        await tg.answerCallback(query.id);
        if (chatId) await sendWelcome(chatId, deps);
      } else if (isFreeTextCallback(query.data)) {
        if (voice) await handleFreeTextCallback(query, deps);
        else {
          await tg.answerCallback(query.id);
          if (chatId) await sendWelcome(chatId, deps);
        }
      } else if (isRatingCallback(query.data) || isVoiceCallback(query.data)) {
        if (voice && isRatingCallback(query.data)) await handleRatingCallback(query, deps);
        else if (voice) await handleVoiceCallback(query, deps);
        else {
          await tg.answerCallback(query.id);
          if (chatId) await sendWelcome(chatId, deps);
        }
      } else {
        await handleCallback(update.callback_query, deps);
      }
      return;
    }
    // A message Telegram sends again after a draft has moved on (e.g. the
    // words of a card called right) must not answer a later step, such as
    // becoming the address. Message ids only grow within a chat. While the
    // words are being read the same message goes on: the claim decides.
    const seen = session?.voice_slug && session.voice_step ? session.voice_message_id : null;
    if (
      Number.isFinite(seen) &&
      Number.isFinite(message.message_id) &&
      (message.message_id < seen ||
        (message.message_id === seen && session.voice_step !== 'freetext_wait'))
    ) {
      return;
    }

    // A new link always starts over, whatever was in progress.
    const start = /^\/start(?:\s+(\S+))?/.exec(message.text ?? '');
    const command = /^\/(\w+)/.exec(message.text ?? '')?.[1];
    const button = matchButton(message.text);

    // A carrier mid-way (photo, reason): a command or a menu button leaves that step.
    if (session?.carrier_step) {
      if (button === 'cancel' || button === 'back') {
        await cancelCarrierStep(chatId, deps);
        return;
      }
      if (!command && !button) {
        await handleCarrierMessage(message, session, pickPhotoFileId(message), deps);
        return;
      }
      await store.saveSession(chatId, {
        carrier_step: null,
        carrier_task_id: null,
        extension_hours: null,
      });
    }

    if (start) {
      const accountToken = parseAccountPayload(start[1]);
      const inviteToken = parseInvitePayload(start[1]);
      const voiceSlug = parseVoicePayload(start[1]);
      const territory = parseTerritoryPayload(start[1]);
      const ticket = parseTicketPayload(start[1]);
      if (ticket) await startTicket(chatId, ticket, deps);
      else if (accountToken) await handleAccountLink(chatId, accountToken, deps);
      else if (inviteToken) await handleInvite(chatId, inviteToken, deps);
      else if (voiceSlug && voice) await startVoiceLink(chatId, voiceSlug, deps);
      else if (voiceSlug) await sendWelcome(chatId, deps);
      else if (territory && voice) await enterTerritory(chatId, territory, deps);
      else if (territory) await sendWelcome(chatId, deps);
      else await handleStart(chatId, start[1], deps);
      return;
    }

    if (command === 'tasks') {
      await listCarrierTasks(chatId, deps);
      return;
    }
    if (voice && (command === 'my' || button === 'my')) {
      await listMyAppeals(chatId, deps);
      return;
    }
    if (voice && (command === 'new' || button === 'report')) {
      await startReport(chatId, deps);
      return;
    }
    if (command === 'help' || button === 'help') {
      await sendHelp(chatId, deps);
      return;
    }
    if (command === 'lang' || button === 'lang') {
      await toggleLanguage(chatId, deps);
      return;
    }
    if (voice && button === 'territory') {
      await askTerritory(chatId, deps);
      return;
    }
    if ((button === 'cancel' || button === 'back') && !session?.voice_step) {
      if (voice) await cancelVoice(chatId, deps);
      else await sendWelcome(chatId, deps);
      return;
    }

    if (/^\/stop\b/.test(message.text ?? '')) {
      const removed = await store.disconnectChat(chatId);
      await tg.sendMessage(
        chatId,
        removed > 0 ? textFor(lang).disconnected : textFor(lang).notConnected,
      );
      return;
    }

    if (FREETEXT_STEPS.has(session?.voice_step)) {
      await handleFreeTextMessage(message, session, deps);
      return;
    }
    if (session?.voice_step) {
      await handleVoiceMessage(message, session, deps);
      return;
    }

    const fileId = pickPhotoFileId(message);
    if (fileId) {
      await handlePhoto(chatId, fileId, deps);
      return;
    }

    await sendWelcome(chatId, deps);
  } catch (error) {
    console.error('[telegram] update failed:', error.message);
    if (chatId) await tg.sendMessage(chatId, textFor(lang).failed).catch(() => {});
  }
}
