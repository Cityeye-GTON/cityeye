/**
 * Shared low-level client for the Upstash Redis REST API.
 *
 * Used by rateLimit.js and analyzeCache.js. When
 * UPSTASH_REDIS_REST_URL/TOKEN are not set, HAS_UPSTASH is false and
 * callers fall back to their own in-memory implementations.
 */

const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
export const HAS_UPSTASH = Boolean(UPSTASH_URL && UPSTASH_TOKEN);

async function upstashRequest(path, { method = 'GET', body, timeoutMs } = {}) {
  const ctrl = timeoutMs ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${UPSTASH_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${UPSTASH_TOKEN}`,
        ...(body != null ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body != null ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`Upstash ${method} ${path || '/'} failed: ${res.status}`);
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * GET <key> — returns the parsed JSON value, or null when the key is
 * missing or the stored payload is not valid JSON.
 */
export async function upstashGetJson(key) {
  const res = await upstashRequest(`/get/${encodeURIComponent(key)}`);
  const json = await res.json();
  const raw = json?.result;
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * SET <key> <JSON.stringify(value)> EX <ttlSec>
 */
export async function upstashSetEx(key, value, ttlSec) {
  await upstashRequest('', {
    method: 'POST',
    body: ['SET', key, JSON.stringify(value), 'EX', String(ttlSec)],
  });
}

/**
 * POST /pipeline with an array of commands. Returns the raw array of
 * per-command { result } objects.
 */
export async function upstashPipeline(commands, { timeoutMs } = {}) {
  const res = await upstashRequest('/pipeline', {
    method: 'POST',
    body: commands,
    timeoutMs,
  });
  return res.json();
}

/**
 * EXPIRE <key> <ttlSec>, fire-and-forget (errors are swallowed by the
 * caller's .catch).
 */
export function upstashExpire(key, ttlSec) {
  return upstashRequest(`/expire/${encodeURIComponent(key)}/${ttlSec}`, { method: 'POST' });
}
