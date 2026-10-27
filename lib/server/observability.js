/**
 * Unified observability surface.
 *
 * Goals:
 *   - `captureError(err, ctx)` — always safe to call, even when Sentry isn't
 *     installed. Falls back to `console.error` with a structured payload.
 *   - `captureMessage(msg, level, ctx)` — same for warnings / info.
 *   - `withRouteInstrumentation(name, handler)` — wraps a Next.js route
 *     handler in try/catch, timing, and breadcrumbs.
 *
 * Sentry is loaded dynamically so that environments without the package
 * installed (local dev, first-time clone) don't crash at import time.
 */

let sentry = null;
let sentryLoadAttempted = false;

async function getSentry() {
  if (sentryLoadAttempted) return sentry;
  sentryLoadAttempted = true;
  if (!process.env.SENTRY_DSN) return null;
  try {
    // Dynamic import — @sentry/nextjs is an optional dep in terms of build
    // time; we only need it when a DSN is configured at runtime.
    const mod = await import('@sentry/nextjs');
    sentry = mod;
    return sentry;
  } catch {
    // Package not installed → fall back to console sink.
    sentry = null;
    return null;
  }
}

function sanitize(ctx) {
  if (!ctx || typeof ctx !== 'object') return undefined;
  // Strip obviously large fields to avoid 50MB breadcrumbs.
  const { image, image_url, images, audio_base64, ...rest } = ctx;
  return rest;
}

export async function captureError(error, ctx = {}) {
  try {
    const sdk = await getSentry();
    if (sdk?.captureException) {
      sdk.captureException(error, { extra: sanitize(ctx) });
      return;
    }
  } catch {}
  console.error('[observability] error:', error?.message || error, sanitize(ctx));
  if (error?.stack) console.error(error.stack);
}

export async function captureMessage(message, level = 'warning', ctx = {}) {
  try {
    const sdk = await getSentry();
    if (sdk?.captureMessage) {
      sdk.captureMessage(message, { level, extra: sanitize(ctx) });
      return;
    }
  } catch {}
  const logger = level === 'error' ? console.error : level === 'info' ? console.info : console.warn;
  logger(`[observability] ${level}:`, message, sanitize(ctx));
}

/**
 * Wrap a Next.js route handler so that any thrown error is captured and a
 * uniform 500 response is returned. Intentionally does NOT swallow the
 * error — it re-throws so Next.js still logs it in the platform.
 *
 * Usage:
 *   export const POST = withRouteInstrumentation('analyze.POST', async req => {
 *     ...
 *   });
 */
// Streaming routes legitimately stay open for tens of seconds — flagging
// them as "slow" was just noise. Override per-route below.
const DEFAULT_SLOW_ROUTE_MS = 10_000;
const SLOW_ROUTE_THRESHOLDS = {
  'analyze.stream.POST': 90_000,
  'analyze.POST': 60_000,
};

export function withRouteInstrumentation(name, handler) {
  const slowMs = SLOW_ROUTE_THRESHOLDS[name] ?? DEFAULT_SLOW_ROUTE_MS;
  return async function instrumentedHandler(...args) {
    const request = args[0];
    const started = Date.now();
    try {
      const result = await handler(...args);
      const duration = Date.now() - started;
      if (duration > slowMs) {
        captureMessage(`slow route: ${name}`, 'warning', {
          duration_ms: duration,
          threshold_ms: slowMs,
          path: request?.url,
        }).catch(() => {});
      }
      return result;
    } catch (error) {
      // Client-aborted streams are not failures — they happen any time the
      // user navigates away mid-analysis. Filter to keep Sentry signal high.
      const aborted = error?.name === 'AbortError'
        || error?.code === 'ERR_ABORTED'
        || error?.aborted === true;
      if (!aborted) {
        await captureError(error, {
          route: name,
          method: request?.method,
          url: request?.url,
          duration_ms: Date.now() - started,
        });
      }
      throw error;
    }
  };
}

/**
 * Convenience: initialise Sentry server-side at module load when configured.
 * Called from `instrumentation.js` so Next.js picks it up in the node runtime.
 */
export async function initServerObservability() {
  const sdk = await getSentry();
  if (!sdk?.init) return;
  sdk.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    tracesSampleRate: 0.1,
    // Scrub PII automatically — Sentry does this by default, but we can be
    // explicit about not sending request bodies since they may contain
    // base64 images or personal descriptions.
    sendDefaultPii: false,
    beforeSend(event) {
      if (event?.request?.data) delete event.request.data;
      return event;
    },
  });
}
