/** Turning forecast numbers into words. Pure, so server, client and tests share it. */

const DEFAULT_TIME_ZONE = 'Asia/Almaty';
const MS_PER_DAY = 86_400_000;
const PEAK_MIN_REPORTS = 14;
const PEAK_MIN_RATIO = 1.3;

function dayNumber(value, timeZone) {
  const text = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(value));
  return Date.parse(`${text}T00:00:00Z`) / MS_PER_DAY;
}

/** How far a forecast date is in calendar days where the site is: negative means it has passed. */
export function daysUntil(predictedAt, now = Date.now(), timeZone = DEFAULT_TIME_ZONE) {
  return dayNumber(predictedAt, timeZone) - dayNumber(now, timeZone);
}

/** Message key for when a site is expected to overflow. */
export function forecastWhenKey(predictedAt, now = Date.now(), timeZone = DEFAULT_TIME_ZONE) {
  const days = daysUntil(predictedAt, now, timeZone);
  if (days < 0) return 'forecast.past';
  if (days === 0) return 'forecast.today';
  if (days === 1) return 'forecast.tomorrow';
  return 'forecast.later';
}

/** Hours as days, to the half day: nobody plans a pickup around 2.3 days. */
export function usualDays(hours) {
  return Math.max(0.5, Math.round((Number(hours) / 24) * 2) / 2);
}

/** The weekday that stands out, or null when none does or there's too little to say. */
export function findPeakWeekday(weekdays) {
  const total = (weekdays ?? []).reduce((sum, day) => sum + day.count, 0);
  if (total < PEAK_MIN_REPORTS) return null;
  const peak = weekdays.reduce((best, day) => (day.count > best.count ? day : best));
  return peak.count >= (total / weekdays.length) * PEAK_MIN_RATIO ? peak : null;
}
