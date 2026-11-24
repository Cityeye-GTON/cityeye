/** How the residents' site writes its 30-day numbers. Pure: the page and the tests share it. */

/** 4 → «4,0 дн.»: one decimal with a comma, the Russian way. */
export function formatDays(value) {
  return `${(Number(value) || 0).toFixed(1).replace('.', ',')} дн.`;
}

/** «↑ 12%» / «↓ 12%» against the previous 30 days; null when there is nothing to compare. */
export function changeText(current, previous) {
  const before = Number(previous) || 0;
  if (before === 0) return null;
  const pct = Math.round(((Number(current) || 0) - before) / (before / 100));
  if (pct === 0) return 'без изменений';
  return `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%`;
}

/** Solved and average are counted over the 30 days; in work and overdue are now. */
export const FIGURE_PERIOD = {
  resolved: 'за 30 дней',
  in_work: 'сейчас',
  avg_days: 'за 30 дней',
  overdue: 'сейчас',
};

/**
 * The comparison under one figure of the stats. The average has nothing to
 * compare when either period solved nothing (its «0» there is not a time).
 */
export function figureChange(stats, id) {
  if (id === 'avg_days' && (!(stats?.resolved > 0) || !(stats?.prev?.resolved > 0))) return null;
  return changeText(stats?.[id], stats?.prev?.[id]);
}
