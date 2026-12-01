/** Display rules for waste sites. Pure, so server, client and tests share them. */
import { translate } from '../i18n/messages.js';

export const SITE_STATUSES = {
  clean: { label: 'Чисто', label_kk: 'Таза', color: '#16a34a' },
  full: { label: 'Заполнена', label_kk: 'Толы', color: '#d97706' },
  overflowing: { label: 'Переполнена', label_kk: 'Толып кеткен', color: '#dc2626' },
};

const UNKNOWN_STATUS = { label: 'Нет данных', label_kk: 'Дерек жоқ', color: '#94a3b8' };
const STALE_COLOR = '#94a3b8';
const DEFAULT_STALE_HOURS = 24;
const MS_PER_HOUR = 3_600_000;
const MIN_CONFIDENCE_PERCENT = 70;

export function isStatusStale(site, settings, now = Date.now()) {
  if (!site?.status_at) return false;
  const hours = Number(settings?.status_stale_hours) || DEFAULT_STALE_HOURS;
  return now - new Date(site.status_at).getTime() > hours * MS_PER_HOUR;
}

/** Label and map colour. A stale status keeps its label but loses its colour. */
export function describeSiteStatus(site, settings, now = Date.now()) {
  const known = SITE_STATUSES[site?.current_status];
  if (!known) return { ...UNKNOWN_STATUS, stale: false };
  if (isStatusStale(site, settings, now)) {
    return { ...known, color: STALE_COLOR, stale: true };
  }
  return { ...known, stale: false };
}

export function describeTaskDeadline(task, now = Date.now(), lang = 'ru') {
  if (task.status === 'done') return { overdue: false, text: translate(lang, 'task.done') };
  const hours = (new Date(task.due_at).getTime() - now) / MS_PER_HOUR;
  const span = Math.abs(hours);
  // From two days on, hours stop being readable: count days.
  const inDays = span >= 48;
  const n = inDays ? Math.round(span / 24) : Math.max(1, Math.round(span));
  return {
    overdue: hours < 0,
    text: translate(lang, `task.${hours < 0 ? 'overdue' : 'left'}${inDays ? 'Days' : ''}`, { n }),
  };
}

/**
 * Order for working through tasks: open ones by deadline, so the most overdue
 * comes first, then closed ones with the latest on top.
 */
export function sortTasksForWork(tasks) {
  const time = (value) => (value ? Date.parse(value) : 0);
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'done';
    const bDone = b.status === 'done';
    if (aDone !== bDone) return aDone ? 1 : -1;
    return aDone ? time(b.closed_at) - time(a.closed_at) : time(a.due_at) - time(b.due_at);
  });
}

/** Nearest site to a point. Plain distance is accurate enough within one area. */
export function findNearestSite(sites, lat, lng) {
  const scale = Math.cos((lat * Math.PI) / 180);
  let nearest = null;
  let best = Infinity;
  for (const site of sites) {
    const dLat = site.lat - lat;
    const dLng = (site.lng - lng) * scale;
    const distance = dLat * dLat + dLng * dLng;
    if (distance < best) {
      best = distance;
      nearest = site;
    }
  }
  return nearest;
}

/** Directions to a site, in whatever maps app the phone opens this with. */
export function buildRouteUrl(site) {
  return `https://yandex.ru/maps/?rtext=~${site.lat},${site.lng}&rtt=auto`;
}

const ROUTE_STOP_LIMIT = 10;

/**
 * An order to visit sites in: the most urgent first, then always the nearest one
 * left. Not the shortest possible route, but sensible and easy to follow.
 */
export function orderRoute(sites) {
  const left = sites.filter((site) => Number.isFinite(site?.lat) && Number.isFinite(site?.lng));
  if (left.length === 0) return [];
  const route = [left.shift()];
  while (left.length > 0 && route.length < ROUTE_STOP_LIMIT) {
    const last = route.at(-1);
    const scale = Math.cos((last.lat * Math.PI) / 180);
    let best = 0;
    let bestDistance = Infinity;
    left.forEach((site, index) => {
      const distance = (site.lat - last.lat) ** 2 + ((site.lng - last.lng) * scale) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    route.push(left.splice(best, 1)[0]);
  }
  return route;
}

/** Directions through several sites, starting from wherever the phone is. */
export function buildDayRouteUrl(sites) {
  const stops = sites.map((site) => `${site.lat},${site.lng}`).join('~');
  return `https://yandex.ru/maps/?rtext=~${stops}&rtt=auto`;
}

/** Which legend entry a site falls under: a stale or unknown status has no colour of its own. */
export function siteLegendKey(site, settings, now = Date.now()) {
  if (!site?.current_status || isStatusStale(site, settings, now)) return 'stale';
  return site.current_status;
}

/** Free-text match on a site's code and address. */
export function matchesSiteSearch(site, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return `${site?.code ?? ''} ${site?.address ?? ''}`.toLowerCase().includes(needle);
}

export const TASK_STATUS_LABELS = {
  open: 'В работе',
  needs_review: 'На ручной проверке',
  done: 'Закрыто',
};

export const TASK_STATUS_LABELS_KK = {
  open: 'Жұмыста',
  needs_review: 'Қолмен тексеруде',
  done: 'Жабылды',
};

/** Plain names for the journal's "по какому правилу". */
export const RULE_LABELS = {
  overflow_creates_task: 'переполненная площадка получает задание со сроком',
  status_stale: 'статус устаревает по истечении срока',
  task_overdue_escalates: 'после срока сообщается по ступеням из настроек',
  photo_check_routes_task: 'при сомнении по фото нужна ручная проверка',
  employee_confirms_close: 'вывоз подтверждает сотрудник',
  task_notifies_carrier: 'перевозчик узнаёт о задании в Telegram',
  telegram_connected: 'подключение к боту по приглашению',
  site_cleaned_notifies: 'жители узнают об уборке площадки',
  manual_review: 'решение сотрудника',
  sites_import: 'импорт списка',
  settings_changed: 'изменение настроек',
  resident_says_unsolved: 'житель считает, что не решено',
  resident_reopened: 'Житель: не решено — возвращено в работу',
  ticket_notify_failed: 'Не удалось отправить уведомление жителю',
  task_taken: 'перевозчик взял задание',
  extension_requested: 'просьба продлить срок',
  extension_decided: 'решение о продлении срока',
  task_deadline_reminder: 'напоминание перед сроком',
  site_repeat_overflow: 'площадка часто переполняется',
  daily_digest: 'утренняя сводка',
  task_assigned: 'назначение исполнителя',
  member_changed: 'назначение сотрудников',
};

export const RULE_LABELS_KK = {
  overflow_creates_task: 'толып кеткен алаңға мерзімі бар тапсырма беріледі',
  status_stale: 'жағдайы мерзім өткенде ескіреді',
  task_overdue_escalates: 'мерзім өткен соң баптаулардағы сатылар бойынша хабарланады',
  photo_check_routes_task: 'фото бойынша күмән болса, қолмен тексеру қажет',
  employee_confirms_close: 'әкетуді қызметкер растайды',
  task_notifies_carrier: 'тасымалдаушы тапсырма туралы Telegram-нан біледі',
  telegram_connected: 'шақыру бойынша ботқа қосылу',
  site_cleaned_notifies: 'тұрғындар алаңның тазаланғанын біледі',
  manual_review: 'қызметкер шешімі',
  sites_import: 'тізімді импорттау',
  settings_changed: 'баптауларды өзгерту',
  resident_says_unsolved: 'тұрғын шешілмеді деп санайды',
  resident_reopened: 'Тұрғын: шешілмеді — жұмысқа қайтарылды',
  ticket_notify_failed: 'Тұрғынға хабарлама жіберілмеді',
  task_taken: 'тасымалдаушы тапсырманы алды',
  extension_requested: 'мерзімді ұзарту өтініші',
  extension_decided: 'мерзімді ұзарту туралы шешім',
  task_deadline_reminder: 'мерзім алдындағы еске салу',
  site_repeat_overflow: 'алаң жиі толып кетеді',
  daily_digest: 'таңғы жиынтық',
  task_assigned: 'орындаушыны тағайындау',
  member_changed: 'қызметкерлерді тағайындау',
};

export const PHOTO_CHECK_LABELS = {
  match: 'Проверка по фото: совпадает',
  mismatch: 'Проверка по фото: есть расхождение',
  doubt: 'Проверка по фото: есть сомнения',
  unavailable: 'Проверка по фото не выполнена',
};

export const PHOTO_CHECK_LABELS_KK = {
  match: 'Фото бойынша тексеру: сәйкес',
  mismatch: 'Фото бойынша тексеру: сәйкессіздік бар',
  doubt: 'Фото бойынша тексеру: күмән бар',
  unavailable: 'Фото бойынша тексеру орындалмады',
};

/**
 * Turn the photo check's answer into a hint for the employee. Only a confident
 * "same place, cleaned" counts as a match. Every task is decided by a person.
 */
export function interpretPhotoCheck(answer) {
  if (!answer || typeof answer !== 'object') return 'unavailable';
  const confident = Number(answer.confidence) >= MIN_CONFIDENCE_PERCENT;
  if (answer.same_place === true && answer.cleaned === true) {
    return confident ? 'match' : 'doubt';
  }
  if (answer.same_place === false || answer.cleaned === false) {
    return confident ? 'mismatch' : 'doubt';
  }
  return 'doubt';
}
