/**
 * Next.js instrumentation entrypoint.
 *
 * Runs once per server process, before any route handler. We use it to
 * bootstrap Sentry (if configured). Client-side init happens separately.
 */
export async function register() {
  // Known limitation: under the Cloudflare Workers (vinext/workerd) runtime
  // this instrumentation hook does not run, so the Sentry server bootstrap
  // below is skipped there. Server-side observability on Cloudflare relies on
  // per-route capture via lib/server/observability.js instead.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initServerObservability } = await import('./lib/server/observability.js');
    await initServerObservability();
  }
}
