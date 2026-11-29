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
