/**
 * Whether demo:refresh may replace the demo data. Pure: it gets counts, the
 * caller reads them from the database.
 *
 * Deleting demo sites, tasks, appeals and problems cascades into rows that
 * demo data never creates: whoever made them is a real person (a resident
 * who followed a demo appeal, a carrier who asked for more time...). Their
 * rows are never deleted by a refresh: it stops and lists them.
 *
 * Staff work on demo rows is demo activity (rehearsals make it every time):
 * progress notes on demo problems (voice_problem_updates) are not counted and
 * go with their problem (on delete cascade). Waste tasks keep staff notes and
 * assignees in their own row, so nothing else hangs off them on the staff side.
 *
 * A ticket number of a demo appeal or report without any subscription is
 * demo data too (a rehearsal made it): the refresh deletes it with the data.
 * With a subscription (ticket_subscriptions) a real chat follows it: it stops.
 *
 * Telegram sessions are the other exception: a session is a chat's current
 * step, not data. One that points at a demo site (waste report draft) or a
 * demo task (carrier step) is detached instead: its draft is cleared, the
 * chat itself stays.
 */

/** Rows that point at demo rows: [key, table, column, what it points at]. */
export const LINKED = [
  ['telegram_sessions.site_id', 'telegram_sessions', 'site_id', 'sites'],
  ['telegram_sessions.carrier_task_id', 'telegram_sessions', 'carrier_task_id', 'tasks'],
  ['telegram_watchers', 'telegram_watchers', 'site_id', 'sites'],
  ['waste_extension_requests', 'waste_extension_requests', 'task_id', 'tasks'],
  ['voice_appeal_owners', 'voice_appeal_owners', 'appeal_id', 'appeals'],
  ['voice_appeal_watchers', 'voice_appeal_watchers', 'appeal_id', 'appeals'],
  ['voice_problem_supports', 'voice_problem_supports', 'problem_id', 'problems'],
  ['voice_problem_ratings', 'voice_problem_ratings', 'problem_id', 'problems'],
  ['public_tickets.voice_appeal', 'public_tickets', 'ref_id', 'appeals'],
  ['public_tickets.waste_report', 'public_tickets', 'ref_id', 'reports'],
  ['ticket_subscriptions', 'ticket_subscriptions', 'code', 'tickets'],
];

/** Deleted with the demo data, not a reason to stop (a subscription still is). */
export const REMOVED = ['public_tickets.voice_appeal', 'public_tickets.waste_report'];

/** Detached, not a reason to stop. */
export const DETACHED = ['telegram_sessions.site_id', 'telegram_sessions.carrier_task_id'];

/**
 * `real`: real rows in the directions ({ waste_sites, voice_appeals, voice_problems }).
 * `linked`: rows pointing at demo rows, by LINKED key.
 * Returns { go, blockers: [{ table, count }], detach: { key: count }, message }.
 */
export function decideRefresh({ real = {}, linked = {} } = {}) {
  const blockers = [];
  for (const [table, count] of Object.entries(real)) {
    if (count > 0) blockers.push({ table: `${table} (is_demo = false)`, count });
  }
  const detach = {};
  for (const [key] of LINKED) {
    const count = linked[key] ?? 0;
    if (count <= 0) continue;
    if (REMOVED.includes(key)) continue;
    if (DETACHED.includes(key)) detach[key] = count;
    else blockers.push({ table: key, count });
  }
  const go = blockers.length === 0;
  const message = go
    ? 'no real rows are touched'
    : `Real rows would be touched, nothing was changed: ${blockers
        .map((b) => `${b.table} ${b.count}`)
        .join(', ')}`;
  return { go, blockers, detach, message };
}
