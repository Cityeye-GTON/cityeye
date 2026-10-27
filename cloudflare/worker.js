/**
 * Custom Cloudflare Worker entrypoint for vinext.
 *
 * Re-exports the vinext fetch handler and adds a `scheduled` handler so
 * Cloudflare Cron Triggers can drive the existing /api/cron/* endpoints
 * (same endpoints Vercel Cron calls on the Vercel deployment).
 */
import vinextHandler from 'vinext/server/fetch-handler';

const CRON_ROUTES = {
  '*/2 * * * *': '/api/cron/notifications',
  '*/5 * * * *': '/api/cron/health-probe',
  '0 3 * * *': '/api/cron/cleanup-idempotency',
  '30 3 * * *': '/api/cron/cleanup-pipeline-runs',
  '0 4 * * *': '/api/cron/cleanup-calibration',
};

export default {
  ...vinextHandler,
  async scheduled(event, env, ctx) {
    const path = CRON_ROUTES[event.cron];
    if (!path) return;
    const origin = env.CRON_ORIGIN || 'https://cityeye.internal';
    const request = new Request(origin + path, {
      headers: { authorization: `Bearer ${env.CRON_SECRET || ''}` },
    });
    ctx.waitUntil(
      Promise.resolve(vinextHandler.fetch(request, env, ctx)).catch((err) => {
        console.error(`Cron ${event.cron} -> ${path} failed:`, err);
      }),
    );
  },
};
