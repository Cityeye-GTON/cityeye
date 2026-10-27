import { NextResponse } from 'next/server';
import { requireAuthenticatedRequest } from '../../../../lib/server/requestAuth.js';
import { createServerSupabaseClient } from '../../../../lib/server/supabaseServer.js';
import { withRouteInstrumentation, captureError } from '../../../../lib/server/observability.js';
import { AppError, CODES, toAppError } from '../../../../lib/server/errors.js';
import { breakerSnapshot } from '../../../../backend/src/alemServices.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Admin-only metrics over ai_pipeline_runs.
 *
 * Surfaces the numbers an oncall actually wants when triage feels off:
 *   - latency p50/p95/p99 by classifier_source
 *   - fallback rate (Anthropic kicked in → Alem is wobbling)
 *   - deadline-exceeded rate (budget squeeze → upstream slow)
 *   - error rate
 *   - token spend (rough cost proxy)
 *
 * Window defaults to 24h, configurable via ?window=1h|6h|24h|7d.
 *
 * No magic SQL — we read raw rows and compute in JS. The table is bounded
 * by retention (oldest interesting window is 7 days; ~tens of thousands of
 * rows max) so this is fine.
 */

const WINDOWS = {
  '1h': 3600_000,
  '6h': 6 * 3600_000,
  '24h': 24 * 3600_000,
  '7d': 7 * 24 * 3600_000,
};

function quantile(sorted, q) {
  // Linear interpolation between order statistics. With Math.floor we got
  // p99 == max whenever sample size < 100, hiding tail behaviour in low-
  // traffic windows. This matches numpy's default ('linear') quantile.
  const n = sorted.length;
  if (!n) return null;
  if (n === 1) return sorted[0];
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return Math.round(sorted[lo] * (1 - frac) + sorted[hi] * frac);
}

function summarize(rows) {
  const total = rows.length;
  if (!total) {
    return {
      total_runs: 0,
      success_rate: null,
      error_rate: null,
      fallback_rate: null,
      deadline_exceeded_rate: null,
      latency_ms: { p50: null, p95: null, p99: null },
      tokens: { prompt: 0, completion: 0, total: 0, avg_per_run: 0 },
      by_classifier: {},
      by_route: {},
      by_severity: {},
      by_error_kind: {},
    };
  }

  // Single pass — old code did 6 row-iterations + a 7th .map for latencies.
  // For the 10k-row max this is ~6× less work; more importantly it avoids
  // the next reviewer wondering whether all the loops see the same data.
  let errored = 0;
  let fallback = 0;
  let deadlineExceeded = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  const latencies = [];
  const byClassifier = Object.create(null);
  const byRoute = Object.create(null);
  const bySeverity = Object.create(null);
  const byErrorKind = Object.create(null);

  for (const r of rows) {
    if (r.error) {
      errored++;
      const kind = r.error_meta?.kind || 'unknown';
      byErrorKind[kind] = (byErrorKind[kind] || 0) + 1;
    }
    if (r.fallback_used) fallback++;
    if (r.deadline_exceeded) deadlineExceeded++;

    const ms = Number(r.total_ms) || 0;
    if (ms > 0) latencies.push(ms);

    promptTokens += r.prompt_tokens || 0;
    completionTokens += r.completion_tokens || 0;
    totalTokens += r.total_tokens || 0;

    const cl = r.classifier_source || 'unknown';
    byClassifier[cl] = (byClassifier[cl] || 0) + 1;
    const rt = r.ai_route || 'unknown';
    byRoute[rt] = (byRoute[rt] || 0) + 1;
    const sv = r.severity || 'unknown';
    bySeverity[sv] = (bySeverity[sv] || 0) + 1;
  }

  latencies.sort((a, b) => a - b);

  return {
    total_runs: total,
    success_rate: Number(((total - errored) / total).toFixed(4)),
    error_rate: Number((errored / total).toFixed(4)),
    fallback_rate: Number((fallback / total).toFixed(4)),
    deadline_exceeded_rate: Number((deadlineExceeded / total).toFixed(4)),
    latency_ms: {
      p50: quantile(latencies, 0.5),
      p95: quantile(latencies, 0.95),
      p99: quantile(latencies, 0.99),
    },
    tokens: {
      prompt: promptTokens,
      completion: completionTokens,
      total: totalTokens,
      avg_per_run: total ? Math.round(totalTokens / total) : 0,
    },
    by_classifier: byClassifier,
    by_route: byRoute,
    by_severity: bySeverity,
    by_error_kind: byErrorKind,
  };
}

export const GET = withRouteInstrumentation('admin.metrics.GET', async function GET(request) {
  let auth;
  try {
    auth = await requireAuthenticatedRequest(request);
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Authentication required' },
      { status: error.statusCode || 401 },
    );
  }

  if (auth.profile?.role !== 'government' || auth.profile?.status !== 'active') {
    return NextResponse.json(
      { error: 'Admin access required', code: CODES.FORBIDDEN },
      { status: 403 },
    );
  }

  try {
    const url = new URL(request.url);
    const windowKey = (url.searchParams.get('window') || '24h').toLowerCase();
    const windowMs = WINDOWS[windowKey];
    if (!windowMs) {
      throw new AppError(`unknown window "${windowKey}"`, {
        statusCode: 400,
        code: CODES.VALIDATION,
        detail: `valid windows: ${Object.keys(WINDOWS).join(', ')}`,
      });
    }

    const sinceIso = new Date(Date.now() - windowMs).toISOString();
    const supabase = createServerSupabaseClient({ authToken: auth.token });

    const COLS_NEW =
      'total_ms, classifier_source, ai_route, severity, prompt_tokens, completion_tokens, total_tokens, fallback_used, deadline_exceeded, error, error_meta, created_at';
    const COLS_LEGACY =
      'total_ms, classifier_source, ai_route, severity, prompt_tokens, completion_tokens, total_tokens, fallback_used, deadline_exceeded, error, created_at';

    let { data, error } = await supabase
      .from('ai_pipeline_runs')
      .select(COLS_NEW)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(10_000);

    // Migration for error_meta may not be applied yet — retry on legacy
    // columns so the dashboard works through the deploy → migrate gap.
    if (error && /column .*error_meta.* does not exist/i.test(error.message || '')) {
      ({ data, error } = await supabase
        .from('ai_pipeline_runs')
        .select(COLS_LEGACY)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(10_000));
    }

    if (error) {
      if (/relation .* does not exist|ai_pipeline_runs/i.test(error.message || '')) {
        return NextResponse.json({
          window: windowKey,
          since: sinceIso,
          summary: summarize([]),
          breakers: breakerSnapshot(),
          warning: 'ai_pipeline_runs table not yet migrated',
        });
      }
      throw error;
    }

    return NextResponse.json({
      window: windowKey,
      since: sinceIso,
      summary: summarize(data || []),
      breakers: breakerSnapshot(),
    });
  } catch (error) {
    const appError = toAppError(error, 'metrics query failed');
    if (appError.statusCode >= 500)
      await captureError(error, { route: 'admin.metrics.GET' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
