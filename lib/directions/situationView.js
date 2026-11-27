/**
 * Pure rules of the situation screen, kept apart from React so they can be tested.
 */

/** How many "no access" answers in a row lock the screen. */
export const DENIALS_TO_LOCK = 2;

export const INITIAL_ACCESS = Object.freeze({ denials: 0, denied: false });

/**
 * One 401/403 may be a hiccup on the way: the old figures stay and the screen
 * asks again. Only two in a row lock it on "Нет доступа". A good answer resets
 * the count; a network error or 5xx neither counts nor resets.
 *
 * @param {{ denials: number, denied: boolean }} prev
 * @param {number} status HTTP status of the latest answer (200 for success)
 */
export function nextAccessState(prev, status) {
  if (prev.denied) return prev;
  if (status === 401 || status === 403) {
    const denials = prev.denials + 1;
    return { denials, denied: denials >= DENIALS_TO_LOCK };
  }
  if (status >= 200 && status < 300) return prev.denials === 0 ? prev : INITIAL_ACCESS;
  return prev;
}

/**
 * Refresh requests never overlap: each new one aborts the previous, and only
 * the newest may put its answer on screen, so a late older answer is dropped.
 */
export function createRefreshGate() {
  let latest = 0;
  let controller = null;
  return {
    begin() {
      controller?.abort();
      controller = new AbortController();
      latest += 1;
      return { id: latest, signal: controller.signal };
    },
    isLatest: (id) => id === latest,
    stop() {
      controller?.abort();
      controller = null;
      latest += 1;
    },
  };
}

// The screen shows the territory's time, whatever the wall PC's clock zone is.
export const SCREEN_TIME_ZONE = 'Asia/Almaty';
const RU = 'ru-RU';

const toDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export function formatClock(value) {
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleTimeString(RU, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: SCREEN_TIME_ZONE,
  });
}

const dayKey = (date) =>
  date.toLocaleDateString(RU, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: SCREEN_TIME_ZONE,
  });

/** Today (in Almaty): only the time; earlier: the date too. */
export function formatEventTime(value, now = new Date()) {
  const date = toDate(value);
  if (!date) return '—';
  if (dayKey(date) === dayKey(now)) return formatClock(date);
  const day = date.toLocaleDateString(RU, {
    day: '2-digit',
    month: '2-digit',
    timeZone: SCREEN_TIME_ZONE,
  });
  return `${day} ${formatClock(date)}`;
}
