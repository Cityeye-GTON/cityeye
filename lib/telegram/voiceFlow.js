/** "Голос района" conversation: topic, then place, then what's wrong. */
import { localized } from '../i18n/messages.js';
import { languageRow } from './language.js';

const MIN_INTERVAL_MS = 30_000;
const MAX_VOICE_SECONDS = 120;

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
  restart: 'Откройте ссылку ещё раз, чтобы начать обращение.',
  tooOften: 'Вы только что отправляли обращение. Подождите немного и попробуйте снова.',
  accepted: 'Спасибо! Обращение принято.',
  willReply: 'Если здесь наберётся системная проблема, мы сообщим, когда её решат.',
  district: 'Район',
  sendLocation: 'Отправить геолокацию',
  noDetails: 'Без описания',
  joined: 'Об этой проблеме уже сообщали: обращений {n}. Ваше обращение добавлено к ней.',
  myNone: 'Вы ещё не отправляли обращений через этого бота.',
  myTitle: 'Ваши последние обращения:',
  statusNew: 'принято',
  statusProblem: 'в общей проблеме, ждёт службы',
  statusWork: 'служба взялась',
  statusDone: 'решено',
  thanksRating: 'Спасибо, ваш ответ учтён.',
  ratingClosed: 'Оценить уже нельзя.',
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
  restart: 'Өтінішті бастау үшін сілтемені қайта ашыңыз.',
  tooOften: 'Сіз жаңа ғана өтініш жібердіңіз. Біраз күтіп, қайталап көріңіз.',
  accepted: 'Рахмет! Өтініш қабылданды.',
  willReply: 'Осы жерде жүйелі мәселе анықталса, ол шешілгенде хабарлаймыз.',
  district: 'Аудан',
  sendLocation: 'Геолокация жіберу',
  noDetails: 'Сипаттамасыз',
  joined: 'Бұл мәселе туралы бұрын да хабарлаған: өтініштер {n}. Сіздің өтінішіңіз оған қосылды.',
  myNone: 'Сіз бұл бот арқылы әлі өтініш жібермегенсіз.',
  myTitle: 'Соңғы өтініштеріңіз:',
  statusNew: 'қабылданды',
  statusProblem: 'ортақ мәселеде, қызметті күтуде',
  statusWork: 'қызмет кірісті',
  statusDone: 'шешілді',
  thanksRating: 'Рахмет, жауабыңыз ескерілді.',
  ratingClosed: 'Енді бағалау мүмкін емес.',
};

const textFor = (lang) => (lang === 'kk' ? KK : RU);

const CLEARED = {
  voice_slug: null,
  voice_step: null,
  voice_topic_id: null,
  voice_lat: null,
  voice_lng: null,
  voice_address: null,
};

const SKIP_DETAILS = 'vs:skip';

/** The /my list: a chat's own appeals and where each one is. */
export async function listMyAppeals(chatId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const appeals = await store.listMyAppeals(chatId);
  if (appeals.length === 0) {
    await tg.sendMessage(chatId, TEXT.myNone);
    return;
  }
  const lines = appeals.map((appeal) => {
    const topic = (lang === 'kk' && appeal.topic?.name_kk) || appeal.topic?.name || '—';
    const date = new Date(appeal.created_at).toLocaleDateString('ru-RU');
    const problem = appeal.problem;
    const status = !problem
      ? TEXT.statusNew
      : problem.status === 'resolved'
        ? `${TEXT.statusDone}${problem.resolution_note ? `: ${problem.resolution_note}` : ''}`
        : problem.in_progress_at
          ? TEXT.statusWork
          : TEXT.statusProblem;
    return `• ${date}, ${topic}: ${status}`;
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
  return typeof data === 'string' && (data.startsWith('vt:') || data.startsWith('vs:'));
}

export async function startVoice(chatId, slug, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const topics = await store.getVoiceTopics(slug);
  if (!topics || topics.length === 0) {
    await tg.sendMessage(chatId, TEXT.notFound);
    return;
  }

  await store.saveSession(chatId, {
    ...CLEARED,
    site_id: null,
    status: null,
    voice_slug: slug,
    voice_step: 'topic',
  });
  await tg.sendMessage(chatId, TEXT.askTopic, {
    reply_markup: {
      inline_keyboard: [
        ...topics.map((topic) => [
          { text: localized(lang, topic, 'name'), callback_data: `vt:${topic.id}` },
        ]),
        languageRow(lang),
      ],
    },
  });
}

async function finish(chatId, session, body, { tg, store, now, lang }) {
  const TEXT = textFor(lang);
  const lastReportAt = session.last_report_at ? Date.parse(session.last_report_at) : 0;
  if (now() - lastReportAt < MIN_INTERVAL_MS) {
    await tg.sendMessage(chatId, TEXT.tooOften);
    return;
  }

  const result = await store.submitAppeal({ ...session, chat_id: chatId }, body);
  await store.saveSession(chatId, { ...CLEARED, last_report_at: new Date(now()).toISOString() });

  const districtName = lang === 'kk' ? (result?.district_kk ?? result?.district) : result?.district;
  const district = districtName ? ` ${TEXT.district}: ${districtName}.` : '';
  // Only an appeal with a point can become part of a systemic problem.
  const canReply = Boolean(result?.appeal_id) && session.voice_lat != null;
  if (canReply) await store.addVoiceWatcher(chatId, result.appeal_id);

  const reply = canReply ? ` ${TEXT.willReply}` : '';
  const joined =
    result?.problem_id && !result.problem_created && result.problem_appeals
      ? ` ${TEXT.joined.replace('{n}', result.problem_appeals)}`
      : '';
  await tg.sendMessage(chatId, `${TEXT.accepted}${district}${joined}${reply}`, {
    reply_markup: { remove_keyboard: true },
  });
}

export async function handleVoiceCallback(query, { tg, store, now, lang }) {
  const TEXT = textFor(lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;

  const session = await store.getSession(chatId);

  if (query.data === SKIP_DETAILS) {
    if (session?.voice_step !== 'details') {
      await tg.sendMessage(chatId, TEXT.restart);
      return;
    }
    await finish(chatId, session, null, { tg, store, now, lang });
    return;
  }

  const topicId = query.data.slice('vt:'.length);
  if (session?.voice_step !== 'topic' || !(await store.isVoiceTopic(session.voice_slug, topicId))) {
    await tg.sendMessage(chatId, TEXT.restart);
    return;
  }

  await store.saveSession(chatId, { voice_step: 'place', voice_topic_id: topicId });
  await tg.sendMessage(chatId, TEXT.askPlace, {
    reply_markup: {
      keyboard: [[{ text: TEXT.sendLocation, request_location: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
}

async function askDetails(chatId, { tg, lang }) {
  const TEXT = textFor(lang);
  await tg.sendMessage(chatId, TEXT.askDetails, {
    reply_markup: { inline_keyboard: [[{ text: TEXT.noDetails, callback_data: SKIP_DETAILS }]] },
  });
}

/** Handles a message in an active conversation. */
export async function handleVoiceMessage(message, session, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  const chatId = message.chat.id;
  const text = message.text?.trim();

  if (session.voice_step === 'topic') {
    await tg.sendMessage(chatId, TEXT.askTopic);
    return;
  }

  if (session.voice_step === 'place') {
    if (message.location) {
      await store.saveSession(chatId, {
        voice_step: 'details',
        voice_lat: message.location.latitude,
        voice_lng: message.location.longitude,
      });
    } else if (text) {
      await store.saveSession(chatId, { voice_step: 'details', voice_address: text });
    } else {
      await tg.sendMessage(chatId, TEXT.needPlace);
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
    await finish(chatId, session, transcript, deps);
    return;
  }

  if (text) {
    await finish(chatId, session, text, deps);
    return;
  }

  await tg.sendMessage(chatId, TEXT.needDetails);
}
