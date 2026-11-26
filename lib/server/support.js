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

/** Same address the shared rate limit uses. */
export function clientIp(request) {
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip')?.trim() || 'anon';
}

/**
 * What an address is limited as. IPv4 stays as it is. An IPv6 client owns a
 * whole /64, so only its first four groups count; IPv4-mapped IPv6
 * (::ffff:1.2.3.4) is the IPv4 address. Anything else is returned unchanged.
 */
export function addressKey(ip) {
  const raw = String(ip ?? '')
    .trim()
    .split('%')[0];
  if (!raw.includes(':')) return raw;

  let head = raw.toLowerCase();
  // An IPv4 tail (a.b.c.d) is two groups.
  const tail = head.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (tail) {
    const parts = tail.slice(2).map(Number);
    if (parts.some((n) => n > 255)) return raw;
    const hex = (a, b) => ((a << 8) | b).toString(16);
    head = `${tail[1]}${hex(parts[0], parts[1])}:${hex(parts[2], parts[3])}`;
  }
  const halves = head.split('::');
  if (halves.length > 2) return raw;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? left.length !== 8 : missing < 1) return raw;
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return raw;
  const words = groups.map((g) => parseInt(g, 16));

  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    return `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  return `${words
    .slice(0, 4)
    .map((w) => w.toString(16).padStart(4, '0'))
    .join(':')}::/64`;
}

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
