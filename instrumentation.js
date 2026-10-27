/**
 * Next.js instrumentation entrypoint.
 *
 * Runs once per server process, before any route handler. We use it to
 * bootstrap Sentry (if configured). Client-side init happens separately.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initServerObservability } = await import('./lib/server/observability.js');
    await initServerObservability();
  }
}
