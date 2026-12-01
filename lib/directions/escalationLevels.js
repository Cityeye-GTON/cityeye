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

// ---- the settings form

function draftRow(item) {
  return {
    level: item.level,
    name: item.name ?? '',
    delay: item.delay_hours == null ? '' : String(item.delay_hours),
    enabled: item.enabled,
  };
}

/** Stored levels as the settings form edits them: text fields. */
export function levelsToDraft(levels) {
  return levels.map(draftRow);
}

/** New stored levels, keeping the rows the person has changed but not saved yet. */
export function mergeLevelsDraft(draft, previous, levels) {
  return levels.map((item) => {
    const row = draft?.find((d) => d.level === item.level);
    const before = previous?.find((p) => p.level === item.level);
    if (!row || !before) return draftRow(item);
    const old = draftRow(before);
    const edited = row.name !== old.name || row.delay !== old.delay || row.enabled !== old.enabled;
    return edited ? row : draftRow(item);
  });
}

/** What goes to the server. An empty hours field on a switched-off level keeps its stored value. */
export function draftToLevels(draft, stored) {
  return draft.map((item) => {
    const saved = stored.find((level) => level.level === item.level);
    const text = item.delay.trim();
    let delay = text === '' ? null : Number(text);
    if (delay === null && !item.enabled) delay = saved?.delay_hours ?? 0;
    return {
      level: item.level,
      name: item.name.trim() || null,
      delay_hours: delay,
      enabled: item.enabled,
    };
  });
}

/** Whether the form holds nothing new to save. */
export function sameLevels(payload, stored) {
  return payload.every((item) => {
    const saved = stored.find((level) => level.level === item.level);
    return (
      saved &&
      (saved.name ?? null) === item.name &&
      (saved.delay_hours ?? 0) === item.delay_hours &&
      saved.enabled === item.enabled
    );
  });
}

const HISTORY_TIME_ZONE = 'Asia/Almaty';

function recipientsRu(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} получатель`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} получателя`;
  return `${n} получателей`;
}

// «30.11 18:00» in the territory's time, whatever the browser's clock zone is.
function dayAndTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: HISTORY_TIME_ZONE,
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}.${parts.month} ${parts.hour}:${parts.minute}`;
}

/**
 * One sent level on a task or problem card:
 * «30.11 18:00 — Ответственный ЖКХ (2 получателя)».
 * @param {{level:number,name:string|null,sent_at:string,recipients:number}} step
 * @param {'ru'|'kk'} [lang]
 */
export function escalationStepLine(step, lang = 'ru') {
  const name = typeof step?.name === 'string' ? step.name.trim() : '';
  const label = name || (lang === 'kk' ? `${step?.level}-саты` : `Ступень ${step?.level}`);
  const count = Math.max(0, Number(step?.recipients) || 0);
  const who = lang === 'kk' ? `${count} алушы` : recipientsRu(count);
  return `${dayAndTime(step?.sent_at)} — ${label} (${who})`;
}
