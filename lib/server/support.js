/**
 * «Поддержать»: a resident's support for a problem, without an account.
 * The database only ever sees two salted hashes (of the browser's random id
 * and of the IP); the salt, the raw IP and the id are never stored or logged.
 */

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

let saltPromise = null;

/** SUPPORT_SALT, else a digest of the service key, so no new secret is needed. */
function supportSalt() {
  const own = process.env.SUPPORT_SALT?.trim();
  if (own) return Promise.resolve(own);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return Promise.reject(new Error('no salt for support hashes'));
  saltPromise ??= sha256Hex(`support-salt:${key}`);
  return saltPromise;
}

/** sha256(`${salt}:${value}`) as 64 lowercase hex characters. */
export async function supportHash(value) {
  return sha256Hex(`${await supportSalt()}:${value}`);
}

// The address helpers live with the rate limits' own (one way to read the IP).
export { addressKey, pickClientIp } from './clientAddress.js';

/**
 * Counts of supports for many problems in one call: Map<problemId, number>.
 * A count is not essential: if it cannot be read, every problem shows 0 and
 * only the error code is logged.
 */
export async function readSupportCounts(supabase, problemIds) {
  const counts = new Map();
  if (!problemIds.length) return counts;
  try {
    const { data, error } = await supabase.rpc('voice_support_counts', {
      p_problem_ids: problemIds,
    });
    if (error) throw Object.assign(new Error('rpc'), { code: error.code });
    for (const row of data ?? []) counts.set(row.problem_id, Number(row.support_count) || 0);
  } catch (error) {
    console.error('[support] counts unavailable, code:', error?.code ?? error?.name ?? 'unknown');
    counts.clear();
  }
  return counts;
}
