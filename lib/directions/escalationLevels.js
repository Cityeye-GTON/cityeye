/**
 * Levels of overdue messages. The same rules as the database
 * (escalation_update_levels), so the form can explain a mistake before saving.
 */

const MAX_NAME = 60;
const MAX_DELAY_HOURS = 720;

function fail(error, level) {
  return level == null ? { ok: false, error } : { ok: false, error, level };
}

/**
 * @param {Array<{level:number,name:string|null,delay_hours:number,enabled:boolean}>} levels
 * @returns {{ ok: true, levels: object[] } | { ok: false, error: string, level?: number }}
 */
export function validateLevels(levels) {
  if (!Array.isArray(levels) || levels.length === 0 || levels.length > 3) {
    return fail('Нужно передать от одной до трёх ступеней');
  }

  const seen = new Set();
  const result = [];
  for (const item of levels) {
    const level = item?.level;
    if (!Number.isInteger(level) || level < 1 || level > 3) {
      return fail('Ступень должна быть от 1 до 3');
    }
    if (seen.has(level)) return fail(`Ступень ${level} указана дважды`, level);
    seen.add(level);

    const enabled = item.enabled === true;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const delay = item.delay_hours;

    if (level === 1 && !enabled) {
      return fail('Первую ступень нельзя выключить', level);
    }
    if (enabled && name.length === 0) {
      return fail(`Назовите ступень ${level}`, level);
    }
    if (name.length > MAX_NAME) {
      return fail(`Название ступени ${level} — не длиннее ${MAX_NAME} символов`, level);
    }
    if (!Number.isInteger(delay) || delay < 0 || delay > MAX_DELAY_HOURS) {
      return fail(`Срок ступени ${level} — целое число часов от 0 до ${MAX_DELAY_HOURS}`, level);
    }
    result.push({ level, name: name || null, delay_hours: delay, enabled });
  }

  const on = (n) => result.some((l) => l.level === n && l.enabled);
  if (on(3) && !on(2)) {
    return fail('Ступень 3 нельзя включить без ступени 2', 3);
  }

  return { ok: true, levels: result.sort((a, b) => a.level - b.level) };
}

/** Whole hours or days past the deadline; 0 if not yet overdue or the date is unreadable. */
export function overdueAmount(dueAt, now, unit) {
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return 0;
  const ms = now - due;
  if (ms <= 0) return 0;
  return Math.floor(ms / (unit === 'days' ? 86_400_000 : 3_600_000));
}
