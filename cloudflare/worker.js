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

// Sent with every answer. No script allow-list: Yandex Maps loads from many
// hosts and a strict list would break the map. These cover framing, sniffing,
// plain HTTP and access to the camera, microphone and location.
const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self), payment=()',
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
};

function withSecurityHeaders(response) {
  // Responses from the framework may be immutable; copy before changing headers.
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  }
  return secured;
}

export default {
  ...vinextHandler,
  async fetch(request, env, ctx) {
    return withSecurityHeaders(await vinextHandler.fetch(request, env, ctx));
  },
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
