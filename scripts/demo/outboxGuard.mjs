/**
 * Counts the Telegram messages queued while a script runs. Demo data must never
 * queue one, so a script takes a snapshot at its start and checks at its end.
 *
 * Every chat is counted. Rows from up to a minute before the start are taken
 * into account too (the database clock may differ from this machine's), minus
 * those that were already there at the start. Only ids and times are printed,
 * never the text of a message.
 */
const SLACK_MS = 60_000;

export async function startOutboxGuard(supabase) {
  const since = new Date(Date.now() - SLACK_MS).toISOString();
  const read = async () => {
    const { data, error } = await supabase
      .from('telegram_outbox')
      .select('id,created_at,status')
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .limit(1000);
    if (error) throw new Error(`read telegram_outbox: ${error.message}`);
    return data ?? [];
  };
  const before = new Set((await read()).map((row) => row.id));
  return {
    /** Rows queued since the start: [{ id, created_at, status }]. */
    async newRows() {
      return (await read()).filter((row) => !before.has(row.id));
    },
  };
}

/** Prints the result; true when nothing was queued. */
export function reportOutbox(rows) {
  if (rows.length === 0) {
    console.log('telegram_outbox: 0 new rows');
    return true;
  }
  console.log(`telegram_outbox: ${rows.length} new rows (must be 0):`);
  for (const row of rows) console.log(`  ${row.id}  ${row.created_at}  ${row.status}`);
  return false;
}
