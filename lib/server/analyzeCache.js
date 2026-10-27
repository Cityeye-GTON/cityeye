/**
 * Cache for /api/analyze pipeline results.
 *
 * Uses Upstash Redis REST API (see upstash.js) when
 * UPSTASH_REDIS_REST_URL/TOKEN are set so the cache is shared across all
 * Fluid Compute instances. Without Upstash we fall back to an in-memory
 * LRU which is per-instance — useful in dev but near-useless in
 * production (each container has its own copy and gets only a small
 * fraction of identical-input requests).
 *
 * Key shape: stable hash of (address, comment, problem_type, role, image,
 * coords). TTL defaults to 5 min — long enough to absorb the typical
 * "user types, retries, hits submit twice" pattern, short enough that any
 * subsequent edit reflects within a few minutes.
 */

import crypto from 'node:crypto';
import { HAS_UPSTASH, upstashGetJson, upstashSetEx } from './upstash.js';

const ANALYZE_CACHE_TTL_SEC = Math.max(
  60,
  Math.floor(Number(process.env.ANALYZE_CACHE_TTL_SEC || 300)),
);
const ANALYZE_CACHE_MAX_ENTRIES = Number(process.env.ANALYZE_CACHE_MAX_ENTRIES || 80);

const KEY_PREFIX = 'analyze:v1:';

// In-memory fallback (only used when Upstash is not configured).
const localCache = new Map();

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function roundCoordinate(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Number(numeric.toFixed(5));
}

export function buildAnalyzeCacheKey(context = {}) {
  const canonical = JSON.stringify({
    address: normalizeText(context.address),
    comment: normalizeText(context.comment),
    problemType: normalizeText(context.problemType),
    reporterRole: normalizeText(context.reporterRole || 'citizen'),
    imageUrl: normalizeText(context.imageUrl),
    imagePresent: Boolean(context.imagePresent),
    lat: roundCoordinate(context.lat),
    lng: roundCoordinate(context.lng),
  });
  // sha1 keeps key length bounded regardless of input size; collisions
  // are not a security concern here, only an availability one.
  const hash = crypto.createHash('sha1').update(canonical).digest('hex');
  return `${KEY_PREFIX}${hash}`;
}

function pruneLocalCache() {
  const now = Date.now();
  for (const [key, entry] of localCache.entries()) {
    if (entry.expiresAt <= now) localCache.delete(key);
  }
  while (localCache.size > ANALYZE_CACHE_MAX_ENTRIES) {
    const oldestKey = localCache.keys().next().value;
    if (!oldestKey) break;
    localCache.delete(oldestKey);
  }
}

export async function getCachedAnalyzeResult(key) {
  if (!key) return null;
  if (HAS_UPSTASH) {
    try {
      return await upstashGetJson(key);
    } catch (err) {
      console.warn('[analyzeCache] upstash GET failed:', err.message);
      return null;
    }
  }
  pruneLocalCache();
  const entry = localCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    localCache.delete(key);
    return null;
  }
  return entry.value;
}

export async function setCachedAnalyzeResult(key, value) {
  if (!key || !value) return;
  if (HAS_UPSTASH) {
    try {
      await upstashSetEx(key, value, ANALYZE_CACHE_TTL_SEC);
      return;
    } catch (err) {
      console.warn('[analyzeCache] upstash SET failed:', err.message);
      return;
    }
  }
  localCache.set(key, {
    value,
    expiresAt: Date.now() + ANALYZE_CACHE_TTL_SEC * 1000,
  });
  pruneLocalCache();
}

export function analyzeCacheBackend() {
  return HAS_UPSTASH ? 'upstash' : 'memory';
}
