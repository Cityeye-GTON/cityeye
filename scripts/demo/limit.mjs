/**
 * One time limit for every database call of the demo scripts: a query that
 * hangs longer than a minute stops the run (Supabase outage of 27.11). The
 * timer is always cleared, so a finished script exits at once.
 */
export const QUERY_LIMIT_MS = 60_000;

export async function withTimeout(promise, action, limitMs = QUERY_LIMIT_MS) {
  let timer;
  const hung = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`BLOCKED: «${action}» did not answer in ${limitMs / 1000} s`)),
      limitMs,
    );
  });
  try {
    return await Promise.race([promise, hung]);
  } finally {
    clearTimeout(timer);
  }
}

/** The data of a Supabase query, or an error naming the action. */
export async function must(query, action) {
  const { data, error } = await withTimeout(query, action);
  if (error) throw new Error(`${action}: ${error.message}`);
  return data;
}

/** An exact row count (head request), or an error naming the action. */
export async function mustCount(query, action) {
  const { count, error } = await withTimeout(query, action);
  if (error) throw new Error(`${action}: ${error.message}`);
  return count ?? 0;
}
