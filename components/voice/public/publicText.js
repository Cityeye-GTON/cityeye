import { Bus, CircleHelp, Construction, Droplets, Flame, Lightbulb, Trash2 } from 'lucide-react';

/** Words of the residents' site of «Голос района», in both languages. */
const TEXT = {
  ru: {
    tagline: 'Голос района · область Абай',
    navMap: 'Карта',
    navFeed: 'Лента',
    signIn: 'Вход для сотрудников',
    newAppeal: 'Подать обращение',
    mapTitle: 'Карта области Абай',
    inView: 'Открытых проблем: {n}',
    appealsInPeriod: 'Обращений за {days} дн.: {n}',
    filterAll: 'Все проблемы',
    filterOverdue: 'Срок прошёл',
    filterWork: 'В работе',
    filterNew: 'Поручение дано',
    filterResolved: 'Решено',
    layerPins: 'Метки',
    layerHeat: 'Тепловая карта',
    layerBoth: 'Оба слоя',
    close: 'Закрыть',
    allTopics: 'Все темы',
    statusOverdue: 'Срок прошёл',
    statusWork: 'В работе',
    statusNew: 'Поручение дано',
    statusResolved: 'Решено',
    statusDismissed: 'Отклонено',
    demoNotice:
      'Сейчас на сайте демонстрационные данные: это примеры, а не настоящие обращения. Настоящие появятся после запуска пилота.',
    demoBadge: 'Пример',
    mineLink: 'Ссылка на мои обращения',
    mineLinkCopied: 'Ссылка скопирована',
    mineLinkHint:
      'Откройте её на другом телефоне или компьютере, чтобы видеть свои обращения и там.',
    mineRestored: 'Обращения из ссылки добавлены: {n}',
    appeals: 'обращений: {n}',
    responsible: 'Ответственный: {name}',
    due: 'Срок: {date}',
    resolvedOn: 'Решено {date}',
    noDistrict: 'Район уточняется',
    progress: 'Ход работы',
    result: 'Результат',
    ratings: 'Жители: решено — {yes}, не решено — {no}',
    feedTitle: 'Лента области Абай',
    feedLead:
      'Когда рядом друг с другом приходит несколько обращений на одну тему, появляется системная проблема. Ей назначают ответственного и срок, а здесь видно, как идёт работа.',
    search: 'Тема, район или служба',
    searchLabel: 'Поиск',
    statusLabel: 'Статус',
    topicLabel: 'Тема',
    nothing: 'Ничего не найдено. Попробуйте другой фильтр.',
    statAppeals: 'Обращений',
    statOpen: 'Открытых проблем',
    statOverdue: 'Срок прошёл',
    statResolved: 'Решено',
    topTopics: 'О чём пишут чаще',
    topDistricts: 'Районы',
    period: 'за {days} дн.',
    mine: 'Мои обращения',
    mineEmpty: 'Здесь появятся обращения, которые вы отправите с этого устройства.',
    mineWaiting: 'Принято. Ждёт похожих обращений рядом',
    mineFailed: 'Не удалось загрузить ваши обращения.',
    sentOn: 'Отправлено {date}',
    reportTitle: 'Сообщить о проблеме',
    reportLead:
      'Выберите тему, отметьте место и коротко опишите. Обращение сразу попадает к акимату и идёт по правилам.',
    stepTopic: 'Тема',
    stepPlace: 'Место',
    stepPlaceHint: 'Нажмите на карту — адрес подставится сам. Можно написать адрес вручную.',
    address: 'Адрес',
    addressExample: 'Семей, ул. Абая 100',
    stepText: 'Описание',
    textHint:
      'Описание необязательно, но помогает быстрее разобраться. Не пишите телефон и ИИН — их уберём.',
    textPlaceholder: 'Что случилось и с какого времени?',
    voice: 'Голосом (KZ/RU)',
    send: 'Отправить обращение',
    sending: 'Отправляем…',
    needTopic: 'Выберите тему',
    needPlace: 'Отметьте место на карте или напишите адрес',
    ready: 'Можно отправлять',
    failed: 'Не удалось отправить. Попробуйте ещё раз.',
    tooMany: 'Слишком много обращений подряд. Попробуйте через несколько минут.',
    doneTitle: 'Обращение принято',
    doneDistrict: 'Район: {district}.',
    doneJoined:
      'Рядом уже есть такая проблема — ваше обращение добавлено к ней. Ответственный и срок уже назначены.',
    doneCreated:
      'Ваше обращение стало последним нужным: появилась системная проблема. Акимат назначит ответственного.',
    doneWaiting:
      'Если рядом придут ещё обращения на эту тему, появится системная проблема с ответственным и сроком.',
    doneTrack: 'Следить за обращением',
    doneAnother: 'Подать ещё одно',
    howTitle: 'Как это работает',
    how1: 'Вы сообщаете о проблеме',
    how2: 'Похожие обращения рядом складываются в одну проблему',
    how3: 'Акимат назначает ответственного и срок',
    how4: 'Вы видите ход работы и результат',
  },
  kk: {
    tagline: 'Аудан үні · Абай облысы',
    navMap: 'Карта',
    navFeed: 'Лента',
    signIn: 'Қызметкерлерге кіру',
    newAppeal: 'Өтініш беру',
    mapTitle: 'Абай облысының картасы',
    inView: 'Ашық мәселелер: {n}',
    appealsInPeriod: '{days} күндегі өтініштер: {n}',
    filterAll: 'Барлық мәселе',
    filterOverdue: 'Мерзімі өтті',
    filterWork: 'Жұмыста',
    filterNew: 'Тапсырма берілді',
    filterResolved: 'Шешілді',
    layerPins: 'Белгілер',
    layerHeat: 'Жылу картасы',
    layerBoth: 'Екеуі де',
    close: 'Жабу',
    allTopics: 'Барлық тақырып',
    statusOverdue: 'Мерзімі өтті',
    statusWork: 'Жұмыста',
    statusNew: 'Тапсырма берілді',
    statusResolved: 'Шешілді',
    statusDismissed: 'Қабылданбады',
    demoNotice:
      'Қазір сайтта демонстрациялық деректер: бұл нақты өтініштер емес, мысалдар. Нақты өтініштер пилот басталғаннан кейін пайда болады.',
    demoBadge: 'Мысал',
    mineLink: 'Менің өтініштерімнің сілтемесі',
    mineLinkCopied: 'Сілтеме көшірілді',
    mineLinkHint:
      'Өтініштеріңізді басқа телефоннан немесе компьютерден көру үшін оны сол жерде ашыңыз.',
    mineRestored: 'Сілтемедегі өтініштер қосылды: {n}',
    appeals: '{n} өтініш',
    responsible: 'Жауапты: {name}',
    due: 'Мерзімі: {date}',
    resolvedOn: '{date} шешілді',
    noDistrict: 'Аудан нақтылануда',
    progress: 'Жұмыс барысы',
    result: 'Нәтиже',
    ratings: 'Тұрғындар: шешілді — {yes}, шешілмеді — {no}',
    feedTitle: 'Абай облысының лентасы',
    feedLead:
      'Бір тақырып бойынша қатар бірнеше өтініш түссе, жүйелі мәселе пайда болады. Оған жауапты мен мерзім белгіленеді, ал жұмыс барысы осында көрінеді.',
    search: 'Тақырып, аудан немесе қызмет',
    searchLabel: 'Іздеу',
    statusLabel: 'Мәртебе',
    topicLabel: 'Тақырып',
    nothing: 'Ештеңе табылмады. Басқа сүзгіні таңдаңыз.',
    statAppeals: 'Өтініштер',
    statOpen: 'Ашық мәселелер',
    statOverdue: 'Мерзімі өтті',
    statResolved: 'Шешілді',
    topTopics: 'Жиі жазатын тақырыптар',
    topDistricts: 'Аудандар',
    period: '{days} күнде',
    mine: 'Менің өтініштерім',
    mineEmpty: 'Осы құрылғыдан жіберген өтініштеріңіз осында көрінеді.',
    mineWaiting: 'Қабылданды. Жақын жерден ұқсас өтініштерді күтуде',
    mineFailed: 'Өтініштеріңізді жүктеу мүмкін болмады.',
    sentOn: '{date} жіберілді',
    reportTitle: 'Мәселе туралы хабарлау',
    reportLead:
      'Тақырыпты таңдап, орнын белгілеп, қысқаша жазыңыз. Өтініш бірден әкімдікке түседі және ереже бойынша өңделеді.',
    stepTopic: 'Тақырып',
    stepPlace: 'Орны',
    stepPlaceHint: 'Картаны басыңыз — мекенжай өзі қойылады. Мекенжайды қолмен жазуға болады.',
    address: 'Мекенжай',
    addressExample: 'Семей, Абай к-сі 100',
    stepText: 'Сипаттама',
    textHint:
      'Сипаттама міндетті емес, бірақ тезірек түсінуге көмектеседі. Телефон мен ЖСН жазбаңыз — оларды өшіреміз.',
    textPlaceholder: 'Не болды және қашаннан бері?',
    voice: 'Дауыспен (KZ/RU)',
    send: 'Өтінішті жіберу',
    sending: 'Жіберілуде…',
    needTopic: 'Тақырыпты таңдаңыз',
    needPlace: 'Картадан орнын белгілеңіз немесе мекенжайды жазыңыз',
    ready: 'Жіберуге болады',
    failed: 'Жіберу мүмкін болмады. Қайталап көріңіз.',
    tooMany: 'Өтініштер тым көп. Бірнеше минуттан кейін қайталаңыз.',
    doneTitle: 'Өтініш қабылданды',
    doneDistrict: 'Аудан: {district}.',
    doneJoined:
      'Жақын жерде осындай мәселе бар — өтінішіңіз соған қосылды. Жауапты мен мерзім белгіленген.',
    doneCreated:
      'Сіздің өтінішіңіз соңғы қажеттісі болды: жүйелі мәселе пайда болды. Әкімдік жауаптыны белгілейді.',
    doneWaiting:
      'Жақын жерден осы тақырып бойынша тағы өтініштер түссе, жауаптысы мен мерзімі бар жүйелі мәселе пайда болады.',
    doneTrack: 'Өтінішті бақылау',
    doneAnother: 'Тағы біреуін беру',
    howTitle: 'Бұл қалай жұмыс істейді',
    how1: 'Сіз мәселе туралы хабарлайсыз',
    how2: 'Жақын жердегі ұқсас өтініштер бір мәселеге біріктіріледі',
    how3: 'Әкімдік жауапты мен мерзімді белгілейді',
    how4: 'Сіз жұмыс барысы мен нәтижесін көресіз',
  },
};

export function publicText(lang, key, params) {
  const template = TEXT[lang]?.[key] ?? TEXT.ru[key] ?? key;
  return params
    ? template.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''))
    : template;
}

/**
 * How each topic looks: an icon and a colour. Topics are matched by their
 * Russian name, so a new topic still gets a look, the neutral one.
 */
const TOPIC_LOOKS = [
  { match: 'мусор', icon: Trash2, color: '#ea580c', pin: 'waste' },
  { match: 'отоплен', icon: Flame, color: '#dc2626', pin: 'utilities' },
  { match: 'вод', icon: Droplets, color: '#2563eb', pin: 'utilities' },
  { match: 'освещ', icon: Lightbulb, color: '#d97706', pin: 'lighting' },
  { match: 'дорог', icon: Construction, color: '#b91c1c', pin: 'road' },
  { match: 'транспорт', icon: Bus, color: '#0f766e', pin: 'other' },
];
const OTHER_LOOK = { icon: CircleHelp, color: '#64748b', pin: 'other' };

export function topicLook(topic) {
  const name = String(topic?.name ?? '').toLowerCase();
  return TOPIC_LOOKS.find((look) => name.includes(look.match)) ?? OTHER_LOOK;
}

/** Where a problem stands, in the words a resident uses. */
export function problemStage(problem) {
  if (problem.status === 'resolved') return 'resolved';
  if (problem.status === 'dismissed') return 'dismissed';
  if (problem.overdue) return 'overdue';
  if (problem.in_progress_at) return 'work';
  return 'new';
}

export const STAGE_STYLE = {
  overdue: { key: 'statusOverdue', className: 'border-rose-200 bg-rose-50 text-rose-700' },
  work: { key: 'statusWork', className: 'border-amber-200 bg-amber-50 text-amber-800' },
  new: { key: 'statusNew', className: 'border-gov-100 bg-gov-50 text-gov-700' },
  resolved: {
    key: 'statusResolved',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  dismissed: {
    key: 'statusDismissed',
    className: 'border-city-border bg-city-surface2 text-city-muted',
  },
};

export function formatDay(value, lang) {
  return new Date(value).toLocaleDateString(lang === 'kk' ? 'kk-KZ' : 'ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

const MY_APPEALS_KEY = (slug) => `cityeye_my_appeals:${slug}`;
const MY_APPEALS_LIMIT = 20;

/** Appeal ids sent from this browser, newest first. */
export function readMyAppeals(slug) {
  try {
    const ids = JSON.parse(window.localStorage.getItem(MY_APPEALS_KEY(slug)) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberMyAppeal(slug, id) {
  const ids = [id, ...readMyAppeals(slug).filter((item) => item !== id)].slice(0, MY_APPEALS_LIMIT);
  window.localStorage.setItem(MY_APPEALS_KEY(slug), JSON.stringify(ids));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Appeal ids from a restore link: `#mine=<id>,<id>`. Anything else is ignored. */
export function parseMineHash(hash) {
  const match = /(?:^#|&)mine=([^&]*)/.exec(String(hash ?? ''));
  if (!match) return [];
  const ids = decodeURIComponent(match[1])
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID.test(id));
  return [...new Set(ids)].slice(0, MY_APPEALS_LIMIT);
}

/** The link that brings this browser's appeals to another device. */
export function mineLink(origin, slug, ids) {
  return `${origin}/d/${slug}/feed#mine=${ids.join(',')}`;
}

/**
 * Take appeals from a restore link into this browser and drop the hash from
 * the address bar. Returns how many were new.
 */
export function importMineHash(slug) {
  const ids = parseMineHash(window.location.hash);
  if (ids.length === 0) return 0;
  const known = readMyAppeals(slug);
  const fresh = ids.filter((id) => !known.includes(id));
  const merged = [...fresh, ...known].slice(0, MY_APPEALS_LIMIT);
  window.localStorage.setItem(MY_APPEALS_KEY(slug), JSON.stringify(merged));
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return fresh.length;
}
