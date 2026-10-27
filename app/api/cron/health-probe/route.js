import { NextResponse } from 'next/server';
import { captureMessage, captureError } from '../../../../lib/server/observability.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Health-probe cron.
 *
 * Hits our own /api/health?deep=true and, when it sees something it doesn't
 * like, emits a Sentry warning so oncall is paged via the usual alerting
 * pipeline. Without this, /health returning `degraded` is decoration —
 * nobody is watching it.
 *
 * What we flag:
 *   - any open circuit breaker (alem.chat, alem.embeddings, etc.)
 *   - any deep_check status === 'error'
 *   - HTTP errors fetching /health itself
 *
 * Schedule: every 5 min via vercel.json.
 */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get('authorization') || '';
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  // Build absolute URL — Vercel sets VERCEL_URL on every deployment.
  const base =
    process.env.HEALTH_PROBE_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null) ||
    new URL(request.url).origin;

  const probeUrl = `${base}/api/health?deep=true`;

  try {
    const res = await fetch(probeUrl, {
      headers: { 'user-agent': 'cityeye-health-probe' },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      await captureMessage(`health probe HTTP ${res.status}`, 'error', {
        route: 'cron.health_probe',
        probe_url: probeUrl,
      });
      return NextResponse.json({ ok: false, status: res.status }, { status: 200 });
    }

    const body = await res.json();
    const issues = [];

    if (body.degraded?.length) {
      issues.push(`breakers_open: ${body.degraded.join(',')}`);
    }
    if (Array.isArray(body.deep_checks)) {
      for (const check of body.deep_checks) {
        if (check.status === 'error') {
          issues.push(`deep_check_failed: ${check.name} — ${check.error}`);
        }
      }
    }

    if (issues.length > 0) {
      await captureMessage('health probe found issues', 'warning', {
        route: 'cron.health_probe',
        issues,
        breakers: body.breakers,
        deep_checks: body.deep_checks,
      });
    }

    return NextResponse.json({
      ok: issues.length === 0,
      issues,
      probed_at: new Date().toISOString(),
    });
  } catch (error) {
    await captureError(error, { route: 'cron.health_probe', probe_url: probeUrl }).catch(() => {});
    return NextResponse.json({ ok: false, error: error.message }, { status: 200 });
  }
}
