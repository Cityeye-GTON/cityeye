/** Display rules for waste sites. Pure, so server, client and tests share them. */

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

export function describeTaskDeadline(task, now = Date.now()) {
  if (task.status === 'done') return { overdue: false, text: 'Закрыто' };
  const hours = (new Date(task.due_at).getTime() - now) / MS_PER_HOUR;
  if (hours < 0) {
    return { overdue: true, text: `Просрочено на ${Math.max(1, Math.round(-hours))} ч` };
  }
  return { overdue: false, text: `Осталось ${Math.max(1, Math.round(hours))} ч` };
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

/** Plain names for the journal's "по какому правилу". */
export const RULE_LABELS = {
  overflow_creates_task: 'переполненная площадка получает задание со сроком',
  status_stale: 'статус устаревает по истечении срока',
  task_overdue_escalates: 'просроченное задание уходит в акимат',
  photo_check_routes_task: 'при сомнении по фото нужна ручная проверка',
  employee_confirms_close: 'вывоз подтверждает сотрудник',
  task_notifies_carrier: 'перевозчик узнаёт о задании в Telegram',
  telegram_connected: 'подключение к боту по приглашению',
  site_cleaned_notifies: 'жители узнают об уборке площадки',
  manual_review: 'решение сотрудника',
  sites_import: 'импорт списка',
};

export const PHOTO_CHECK_LABELS = {
  match: 'Проверка по фото: совпадает',
  mismatch: 'Проверка по фото: есть расхождение',
  doubt: 'Проверка по фото: есть сомнения',
  unavailable: 'Проверка по фото не выполнена',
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
