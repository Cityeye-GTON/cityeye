/**
 * Rate limiting for expensive API routes.
 *
 * Uses Upstash Redis REST API when UPSTASH_REDIS_REST_URL/TOKEN are set
 * (multi-instance safe), otherwise falls back to an in-memory sliding
 * window which is best-effort on Vercel (one window per lambda instance).
 *
 * Usage inside a route handler:
 *
 *   import { enforceRateLimit, rateLimitResponse } from '.../rateLimit.js';
 *   const limit = await enforceRateLimit(request, { bucket: 'analyze', max: 30, windowSec: 60 });
 *   if (!limit.allowed) return rateLimitResponse(limit);
 */

import { NextResponse } from 'next/server';
import { RATE_LIMIT_ENABLED } from './featureFlags.js';
import { HAS_UPSTASH, upstashPipeline, upstashExpire } from './upstash.js';
import { addressKey, pickClientIp } from './clientAddress.js';

// One way to read the caller's address, for every limit.
export { pickClientIp };

// In-memory fallback storage. Map<key, number[] /* unix ms timestamps */>.
// Automatically trimmed on every read. Safe under concurrent use within a
// single process because Node.js is single-threaded at the JS layer.
const localBuckets = new Map();

// Hard cap on in-memory storage to prevent DoS via unique keys.
const LOCAL_MAX_KEYS = 5000;

// Always the address. The Authorization header is not checked at this point, so
// keying by it would give a made-up token a fresh limit on every request.
function pickSubjectKey(request) {
  return `ip:${addressKey(pickClientIp(request))}`;
}

// Hard ceiling on the upstream Redis call. Without this a hung Upstash POP
// could stall the entire route handler.
const UPSTASH_TIMEOUT_MS = 1500;

async function upstashIncr(key, windowSec) {
  // Pipeline: INCR + EXPIRE (only when the counter is first created)
  const json = await upstashPipeline(
    [
      ['INCR', key],
      ['EXPIRE', key, String(windowSec), 'NX'],
      ['PTTL', key],
    ],
    { timeoutMs: UPSTASH_TIMEOUT_MS },
  );

  // json = [{result: <count>}, {result: 0|1}, {result: <ms>}]
  const count = Number(json?.[0]?.result ?? 0);
  const pttl = Number(json?.[2]?.result ?? windowSec * 1000);

  // If PTTL came back as -1 the key has no expiry — would leak forever.
  // This shouldn't happen because EXPIRE NX runs in the same pipeline, but
  // we also see it after manual ops or partial pipeline replays. Fix it
  // out-of-band so the next request sees a bounded window.
  if (pttl === -1) {
    upstashExpire(key, windowSec).catch(() => {});
    return { count, resetMs: windowSec * 1000 };
  }
  return { count, resetMs: pttl > 0 ? pttl : windowSec * 1000 };
}

function localIncr(key, windowMs) {
  const now = Date.now();
  const threshold = now - windowMs;

  let timestamps = localBuckets.get(key);
  if (!timestamps) {
    if (localBuckets.size >= LOCAL_MAX_KEYS) {
      // Evict the oldest key (Map iteration is insertion order)
      const oldestKey = localBuckets.keys().next().value;
      if (oldestKey !== undefined) localBuckets.delete(oldestKey);
    }
    timestamps = [];
    localBuckets.set(key, timestamps);
  }

  // Drop expired entries
  while (timestamps.length && timestamps[0] < threshold) timestamps.shift();
  timestamps.push(now);

  const earliest = timestamps[0] ?? now;
  const resetMs = Math.max(0, windowMs - (now - earliest));
  return { count: timestamps.length, resetMs };
}

/**
 * @param {Request} request
 * @param {{ bucket: string, max: number, windowSec: number }} options
 * @returns {Promise<{ allowed: boolean, count: number, max: number, resetMs: number, bucket: string }>}
 */
export async function enforceRateLimit(request, options) {
  const { bucket, max, windowSec } = options;
  if (!RATE_LIMIT_ENABLED) {
    return { allowed: true, count: 0, max, resetMs: 0, bucket };
  }
  if (!bucket || !Number.isFinite(max) || !Number.isFinite(windowSec)) {
    throw new Error('enforceRateLimit requires { bucket, max, windowSec }');
  }

  const subject = pickSubjectKey(request);
  const key = `rl:${bucket}:${subject}`;

  try {
    const { count, resetMs } = HAS_UPSTASH
      ? await upstashIncr(key, windowSec)
      : localIncr(key, windowSec * 1000);

    return {
      allowed: count <= max,
      count,
      max,
      resetMs,
      bucket,
    };
  } catch (error) {
    // Fail open: if the rate limiter itself is broken, don't 500 the user.
    // Log so we notice in Sentry.
    console.warn('[rateLimit] check failed, failing open:', error.message);
    return { allowed: true, count: 0, max, resetMs: 0, bucket };
  }
}

/**
 * A limit all copies of the site share, kept in the database. For the few
 * public actions worth abusing (a resident's appeal). The IP is hashed before
 * it leaves the server.
 * @param {Request} request
 * @param {{ bucket: string, max: number, windowSec: number, userId?: string | null,
 *   failClosed?: boolean }} options
 *   `userId`: limit this account instead of the address. Only an id the server
 *   has already verified, never anything read from the request.
 *   `failClosed`: refuse when the check itself fails. For actions that cost
 *   money or fill the storage; by default a failure lets the request through.
 */
export async function enforceSharedRateLimit(
  request,
  { bucket, max, windowSec, userId = null, failClosed = false },
) {
  const open = { allowed: true, count: 0, max, resetMs: 0, bucket };
  if (!RATE_LIMIT_ENABLED) return open;

  try {
    const who = userId ? `user:${userId}` : addressKey(pickClientIp(request));
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`cityeye:${who}`),
    );
    const subject = [...new Uint8Array(digest)]
      .slice(0, 16)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');

    const { createServiceSupabaseClient } = await import('./supabaseServer.js');
    const { data, error } = await createServiceSupabaseClient().rpc('rate_limit_take', {
      p_bucket: bucket,
      p_subject: subject,
      p_max: max,
      p_window_sec: windowSec,
    });
    if (error) throw new Error(error.message);
    return data === false
      ? { ...open, allowed: false, count: max + 1, resetMs: windowSec * 1000 }
      : open;
  } catch (error) {
    console.warn(
      `[rateLimit] shared check failed, failing ${failClosed ? 'closed' : 'open'}:`,
      error.message,
    );
    return failClosed ? { ...open, allowed: false, resetMs: 30_000 } : open;
  }
}

/**
 * Build standard X-RateLimit-* headers from a check result.
 *
 * Use on 2xx responses so clients can throttle proactively before they hit
 * the cliff. Returns a plain object suitable for spreading into a Headers
 * init.
 */
export function rateLimitHeaders(result) {
  if (!result || !Number.isFinite(result.max)) return {};
  const remaining = Math.max(0, result.max - (result.count || 0));
  const resetSec = Math.max(0, Math.ceil((result.resetMs || 0) / 1000));
  return {
    'X-RateLimit-Limit': String(result.max),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(resetSec),
  };
}

/**
 * Build a 429 response with standard headers.
 */
export function rateLimitResponse(result) {
  const retryAfterSec = Math.max(1, Math.ceil(result.resetMs / 1000));
  return NextResponse.json(
    {
      error: 'Rate limit exceeded',
      detail: `Too many requests in bucket "${result.bucket}". Try again in ${retryAfterSec}s.`,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(result.max),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(retryAfterSec),
      },
    },
  );
}
