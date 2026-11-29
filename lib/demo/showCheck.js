/**
 * Pure parts of the show-day commands (demo:check, demo:cleanup-show).
 */

/**
 * Folds the steps of demo:check into one verdict.
 * A step: { name, ok, detail?, skipped? }. `skipped` is a step that could
 * not be run («не проверено»): it is shown, but does not make it «НЕ ГОТОВО».
 * Returns { ready, line, problems: ['1. ...'], notes: [...] }.
 */
export function foldChecks(steps) {
  const failed = steps.filter((step) => !step.ok && !step.skipped);
  const problems = failed.map(
    (step, i) => `${i + 1}. ${step.name}${step.detail ? `: ${step.detail}` : ''}`,
  );
  const notes = steps
    .filter((step) => step.skipped)
    .map((step) => `не проверено: ${step.name}${step.detail ? ` (${step.detail})` : ''}`);
  const ready = failed.length === 0;
  return { ready, line: ready ? 'ГОТОВО' : 'НЕ ГОТОВО', problems, notes };
}

/** Is a mark at `at` (ISO string / ms) fresher than `maxHours` before `now`? */
export function isFresh(at, now, maxHours) {
  const time = typeof at === 'number' ? at : Date.parse(at ?? '');
  if (!Number.isFinite(time)) return false;
  return now - time < maxHours * 3_600_000;
}

// Latin look-alikes of the ticket letters, as the database function
// ticket_normalize_code folds them (H is the look-alike of Cyrillic Н).
const LOOKALIKE = { A: 'А', B: 'Б', K: 'К', N: 'Н', H: 'Н' };

/**
 * A ticket number as a person types it («АБ-0012», «ab0012», «AB 12») to the
 * canonical form («АБ-0012»), or null. Same rule as ticket_normalize_code:
 * prefixes АБ (Абай) and КН (Қонаев), 1-9 digits, padded to 4.
 */
export function parseTicketCode(input) {
  if (typeof input !== 'string') return null;
  let text = input.replace(/\s/g, '').toUpperCase();
  text = [...text].map((ch) => LOOKALIKE[ch] ?? ch).join('');
  const match = /^(АБ|КН)-?([0-9]{1,9})$/.exec(text);
  if (!match) return null;
  const number = BigInt(match[2]);
  const digits = number < 10000n ? number.toString().padStart(4, '0') : number.toString();
  return `${match[1]}-${digits}`;
}

const DAY = 86_400_000;

/**
 * May demo:cleanup-show delete this appeal? Only a real (not demo) appeal
 * made during the last 24 hours: what the live show created.
 * Returns { ok, reason }.
 */
export function decideShowCleanup({ appeal, ticket, now }) {
  if (!ticket || !appeal) return { ok: false, reason: 'такого обращения нет' };
  if (ticket.is_demo || appeal.is_demo) {
    return { ok: false, reason: 'это демо-обращение, его убирает demo:refresh' };
  }
  const created = Date.parse(appeal.created_at);
  if (!Number.isFinite(created) || now - created > DAY) {
    return { ok: false, reason: 'обращение создано больше 24 часов назад' };
  }
  return { ok: true, reason: '' };
}

/**
 * A re-run after a stop between «appeal deleted» and «its problem deleted»:
 * the problem id comes from the operator (`--problem`, printed by the first
 * run). It may be deleted only if it exists, is not demo, was created in the
 * last 24 hours and has no appeal left. `appealsLeft` is the live count.
 */
export function decideOrphanProblem({ problem, appealsLeft, now }) {
  if (!problem) return { ok: false, reason: 'такой проблемы нет (уже удалена)' };
  if (problem.is_demo) return { ok: false, reason: 'это демо-проблема, её убирает demo:refresh' };
  if (appealsLeft > 0) return { ok: false, reason: `к проблеме ещё привязано обращений: ${appealsLeft}` };
  const created = Date.parse(problem.created_at);
  if (!Number.isFinite(created) || now - created > DAY) {
    return { ok: false, reason: 'проблема создана больше 24 часов назад' };
  }
  return { ok: true, reason: '' };
}

/** Minutes between runs of a simple schedule (every N minutes or every minute), else null. */
export function scheduleEveryMinutes(schedule) {
  const text = String(schedule ?? '').trim();
  if (/^\*( \*){4}$/.test(text)) return 1;
  const match = /^\*\/(\d{1,2})( \*){4}$/.exec(text);
  return match ? Number(match[1]) : null;
}

/**
 * Cron health from cron_recent_status rows { jobname, schedule, runs, failed }
 * over the last `minutes`. A failed run, or no run at all of a job that runs
 * at least every 5 minutes, is a problem. Returns { ok, problems: [text] }.
 */
export function judgeCron(rows, minutes = 15) {
  const problems = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, problems: ['нет ни одной активной задачи по расписанию'] };
  }
  for (const row of rows) {
    if (row.failed > 0) problems.push(`${row.jobname}: сбоев за ${minutes} мин — ${row.failed}`);
    const every = scheduleEveryMinutes(row.schedule);
    if (every !== null && every <= 5 && row.runs === 0) {
      problems.push(`${row.jobname}: нет запусков за ${minutes} мин`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Which chats of the cleaned appeal may lose their consent and session.
 * `chats`: [{ chat_id, other }], `other` = owner, watcher and subscription
 * rows of the chat left after the appeal's own rows were removed. A chat with
 * other rows is a resident with other business: nothing of it is touched.
 */
export function planChatCleanup(chats) {
  const clear = [];
  const keep = [];
  for (const chat of chats) (chat.other > 0 ? keep : clear).push(chat.chat_id);
  return { clear, keep };
}

/** Is the photo a public file of the project's own reports-images bucket? Returns the key or null. */
export function ownPhotoKey(url, supabaseUrl) {
  if (!url || !supabaseUrl) return null;
  const prefix = `${String(supabaseUrl).replace(/\/$/, '')}/storage/v1/object/public/reports-images/`;
  if (!url.startsWith(prefix)) return null;
  const key = url.slice(prefix.length);
  return /^[A-Za-z0-9._-]+$/.test(key) ? key : null;
}
