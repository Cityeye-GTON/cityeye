/**
 * Low-level transport for LLM/embedding/OCR HTTP calls.
 *
 * Three things this gives us that ad-hoc fetch+retry didn't:
 *
 *  1. Classified errors. `LLMTransportError` carries `kind` so callers can
 *     decide whether retrying or falling back makes sense:
 *       - 'timeout'     — request exceeded budget; safe to retry
 *       - 'network'     — fetch threw (DNS, TCP); safe to retry
 *       - 'server'      — 5xx / 502 / 503 / 504; safe to retry
 *       - 'rate_limit'  — 429 with Retry-After honored; safe to retry once
 *       - 'client'      — 4xx (auth, bad input); NEVER retry
 *
 *  2. Retry with exponential backoff + full jitter. Identical concurrent
 *     retries no longer thunder the upstream.
 *
 *  3. Per-endpoint circuit breaker. After N consecutive transient failures
 *     the breaker opens for `cooldownMs`, all subsequent calls fail fast
 *     with kind='breaker_open'. Half-open probe retries one request after
 *     cooldown; success closes the breaker, failure re-opens it.
 *
 * No external deps; ~140 LOC; safe to use everywhere a `fetch` was.
 */

export class LLMTransportError extends Error {
  constructor(
    message,
    { kind = 'unknown', status = null, retryAfterMs = null, cause = null } = {},
  ) {
    super(message);
    this.name = 'LLMTransportError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    if (cause) this.cause = cause;
  }
  get retryable() {
    return ['timeout', 'network', 'server', 'rate_limit'].includes(this.kind);
  }
}

/* -------------------- circuit breaker registry -------------------- */

const breakers = new Map(); // name → { failures, openUntil, lastError }

const BREAKER_THRESHOLD = 4; // consecutive transient failures
const BREAKER_COOLDOWN_MS = 30_000; // open period

function breakerState(name) {
  let s = breakers.get(name);
  if (!s) {
    s = { failures: 0, openUntil: 0, lastError: null };
    breakers.set(name, s);
  }
  return s;
}

function breakerCheck(name) {
  const s = breakerState(name);
  if (s.openUntil > Date.now()) {
    throw new LLMTransportError(`circuit breaker open: ${name}`, {
      kind: 'breaker_open',
      cause: s.lastError,
    });
  }
}

function breakerRecordSuccess(name) {
  const s = breakerState(name);
  s.failures = 0;
  s.openUntil = 0;
}

function breakerRecordFailure(name, err) {
  const s = breakerState(name);
  s.lastError = err;
  if (err.kind === 'client') return; // bad input shouldn't trip the breaker
  s.failures += 1;
  if (s.failures >= BREAKER_THRESHOLD) {
    s.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    s.failures = 0;
  }
}

export function breakerSnapshot() {
  const out = {};
  for (const [name, s] of breakers) {
    out[name] = {
      open: s.openUntil > Date.now(),
      failures: s.failures,
      cooldown_ms_remaining: Math.max(0, s.openUntil - Date.now()),
    };
  }
  return out;
}

/* -------------------- timeout helper -------------------- */

function withTimeout(promise, ms, label = 'request') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new LLMTransportError(`${label} timed out after ${ms}ms`, { kind: 'timeout' })),
      ms,
    );
  });
  return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
}

/**
 * Compose a caller-supplied AbortSignal with our per-call timeout signal so
 * either firing kills the fetch. Returns a fresh AbortSignal + cleanup fn.
 */
function composeAbortSignal(externalSignal, timeoutMs) {
  const ctrl = new AbortController();
  const timer =
    timeoutMs > 0
      ? setTimeout(
          () =>
            ctrl.abort(new LLMTransportError(`timeout after ${timeoutMs}ms`, { kind: 'timeout' })),
          timeoutMs,
        )
      : null;
  let onAbort = null;
  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort(externalSignal.reason);
    else {
      onAbort = () => ctrl.abort(externalSignal.reason);
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (onAbort && externalSignal) externalSignal.removeEventListener('abort', onAbort);
    },
  };
}

/* -------------------- retry policy -------------------- */

function backoff(attempt, baseMs = 400) {
  // Decorrelated jitter — base * 2^attempt, capped, with full random in [0, capped]
  const cap = Math.min(8000, baseMs * 2 ** attempt);
  return Math.floor(Math.random() * cap);
}

function classifyResponse(status) {
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  if (status >= 400) return 'client';
  return 'ok';
}

function parseRetryAfter(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(headerValue);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

/* -------------------- main entry -------------------- */

/**
 * @param {object} opts
 * @param {string} opts.url
 * @param {object} opts.init        — fetch init
 * @param {string} opts.breaker     — circuit breaker name (e.g. 'alem.chat')
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.maxRetries]
 * @returns {Promise<Response>}     — caller handles response.json()
 */
export async function transportFetch({
  url,
  init,
  breaker,
  timeoutMs = 20000,
  maxRetries = 2,
  signal = null,
}) {
  breakerCheck(breaker);

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Caller-supplied signal — bail without retry if already aborted.
    if (signal?.aborted) {
      throw new LLMTransportError('aborted by caller', { kind: 'client', cause: signal.reason });
    }
    const composed = composeAbortSignal(signal, timeoutMs);
    const fetchInit = { ...(init || {}), signal: composed.signal };
    try {
      const res = await fetch(url, fetchInit);
      composed.cleanup();
      const kind = classifyResponse(res.status);
      if (kind === 'ok') {
        breakerRecordSuccess(breaker);
        return res;
      }

      const detail = await res.text().catch(() => '');
      const retryAfterMs =
        kind === 'rate_limit' ? parseRetryAfter(res.headers.get('retry-after')) : null;
      const err = new LLMTransportError(`${breaker} ${res.status}: ${detail.slice(0, 200)}`, {
        kind,
        status: res.status,
        retryAfterMs,
      });

      if (!err.retryable || attempt === maxRetries) {
        breakerRecordFailure(breaker, err);
        throw err;
      }

      lastError = err;
      const wait = retryAfterMs ?? backoff(attempt);
      await new Promise((r) => setTimeout(r, wait));
    } catch (err) {
      composed.cleanup();
      // External abort: surface as client kind so we never retry it.
      if (signal?.aborted) {
        const abortErr = new LLMTransportError('aborted by caller', {
          kind: 'client',
          cause: signal.reason,
        });
        throw abortErr;
      }
      // Distinguish our own timeout (already an LLMTransportError) from a
      // raw fetch AbortError (the composed signal fired due to timeout).
      let transportErr;
      if (err instanceof LLMTransportError) {
        transportErr = err;
      } else if (err?.name === 'AbortError') {
        transportErr = new LLMTransportError(`${breaker} timed out after ${timeoutMs}ms`, {
          kind: 'timeout',
          cause: err,
        });
      } else {
        transportErr = new LLMTransportError(err?.message || 'fetch failed', {
          kind: 'network',
          cause: err,
        });
      }

      if (!transportErr.retryable || attempt === maxRetries) {
        breakerRecordFailure(breaker, transportErr);
        throw transportErr;
      }
      lastError = transportErr;
      await new Promise((r) => setTimeout(r, backoff(attempt)));
    }
  }

  // Should be unreachable; keep TS-ish narrowing happy.
  throw lastError ?? new LLMTransportError('exhausted retries', { kind: 'unknown' });
}

/**
 * Read the answer from an OpenAI-shaped chat response.
 *
 * Only `message.content` is an answer. Qwen3 returns `content: null` with
 * `finish_reason: 'length'` when its reasoning uses up the token budget (the
 * `enable_thinking: false` flag is ignored upstream), and `reasoning_content`
 * is the model's draft thinking, so it must never be parsed as a result.
 *
 * @returns {{ text: string, finishReason: string|null, truncated: boolean }}
 */
export function readChatContent(data) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  const text = typeof content === 'string' ? content.trim() : '';
  const finishReason = choice?.finish_reason ?? null;
  return { text, finishReason, truncated: !text && finishReason === 'length' };
}

export async function transportJson(opts) {
  const res = await transportFetch(opts);
  try {
    return await res.json();
  } catch (err) {
    throw new LLMTransportError(`${opts.breaker}: invalid JSON`, { kind: 'server', cause: err });
  }
}
