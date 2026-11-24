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
