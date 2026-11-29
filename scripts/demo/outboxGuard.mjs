/**
 * Counts the Telegram messages queued while a script runs. Demo data must never
 * queue one, so a script takes a snapshot at its start and checks at its end.
 *
 * Every chat is counted, with an exact count of rows created since the start
 * (minus a minute of slack: the database clock may differ from this machine's),
 * less the rows already there at the start. A real resident writing to the bot
 * during the run is counted too: the check errs on the safe side. Only ids,
 * times and statuses are printed, never a chat or the text of a message.
 */
import { must, mustCount } from './limit.mjs';

const SLACK_MS = 60_000;
const LIST_LIMIT = 50;

export async function startOutboxGuard(supabase) {
  const since = new Date(Date.now() - SLACK_MS).toISOString();
  const count = () =>
    mustCount(
      supabase
        .from('telegram_outbox')
        .select('*', { count: 'exact', head: true })
        .gte('created_at', since),
      'count telegram_outbox',
    );
  const startCount = await count();
  return {
    /** { count, rows: up to 50 newest [{ id, created_at, status }] }. */
    async newRows() {
      const delta = (await count()) - startCount;
      if (delta <= 0) return { count: 0, rows: [] };
      const rows = await must(
        supabase
          .from('telegram_outbox')
          .select('id,created_at,status')
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(Math.min(delta, LIST_LIMIT)),
        'read telegram_outbox',
      );
      return { count: delta, rows };
    },
  };
}

/** Prints the result; true when nothing was queued. */
export function reportOutbox({ count, rows }) {
  if (count === 0) {
    console.log('telegram_outbox: 0 new rows');
    return true;
  }
  console.log(
    `telegram_outbox: ${count} new rows (must be 0; a real resident's message counts too):`,
  );
  for (const row of rows) console.log(`  ${row.id}  ${row.created_at}  ${row.status}`);
  if (count > rows.length) console.log(`  ... and ${count - rows.length} more`);
  return false;
}
