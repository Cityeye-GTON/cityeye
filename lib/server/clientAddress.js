/**
 * The caller's address, read one way for every limit (rate limits and
 * «Поддержать»). Only headers the platform sets itself are trusted:
 *
 *   * Cloudflare: cf-connecting-ip, which a client cannot forge there;
 *   * Vercel (process.env.VERCEL): x-real-ip, set by the platform;
 *   * local runs and tests only (NODE_ENV !== 'production'): the first
 *     X-Forwarded-For entry.
 *
 * X-Forwarded-For is never trusted in production: on Cloudflare a client's own
 * header reaches the app unchanged, so it would give a fresh key per request.
 * Without a trusted header every caller shares the key 'anon'.
 */
export function pickClientIp(request) {
  const headers = request.headers;
  const cf = headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  if (process.env.VERCEL) {
    const realIp = headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
  }
  if (process.env.NODE_ENV !== 'production') {
    const first = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'anon';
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
