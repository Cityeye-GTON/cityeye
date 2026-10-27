import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../lib/server/supabaseServer.js';
import { requireAuthenticatedRequest } from '../../../lib/server/requestAuth.js';
import {
  enforceRateLimit,
  rateLimitResponse,
  rateLimitHeaders,
} from '../../../lib/server/rateLimit.js';
import { withRouteInstrumentation, captureError } from '../../../lib/server/observability.js';
import { CODES, toAppError } from '../../../lib/server/errors.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ESCALATION_RULES = [
  {
    id: 'critical_stale_24h',
    label: 'Критичный кейс без движения >24ч',
    severities: ['critical', 'КРИТИЧНО'],
    statuses: ['new', 'triage'],
    maxAgeHours: 24,
    escalation_level: 'urgent',
  },
  {
    id: 'high_stale_48h',
    label: 'Высокий приоритет без назначения >48ч',
    severities: ['high', 'ВЫСОКО'],
    statuses: ['new', 'triage'],
    maxAgeHours: 48,
    escalation_level: 'warning',
  },
  {
    id: 'waiting_partner_72h',
    label: 'Shared-case завис в ожидании >72ч',
    severities: null, // any severity
    statuses: ['waiting_partner'],
    maxAgeHours: 72,
    escalation_level: 'warning',
  },
  {
    id: 'in_progress_no_update_7d',
    label: 'В работе без обновления >7 дней',
    severities: null,
    statuses: ['in_progress'],
    maxAgeHours: 168,
    escalation_level: 'info',
  },
];

/**
 * GET /api/escalation
 *
 * Scans reports and returns cases that need escalation based on rules.
 * Used by the akimat dashboard to show critical alerts.
 *
 * POST /api/escalation
 *
 * Runs auto-escalation: marks stale critical cases and returns what was updated.
 */

async function findEscalationCandidates(supabase) {
  // Each rule is an independent query — no inter-rule data dependency.
  // Running them in parallel turns p95 latency from O(N×roundtrip) to
  // O(roundtrip). With 4 rules and ~150ms each, this is ~450ms saved.
  const now = Date.now();

  const queries = ESCALATION_RULES.map((rule) => {
    const cutoff = new Date(now - rule.maxAgeHours * 3600000).toISOString();
    let query = supabase
      .from('reports')
      .select(
        'id, title, detected_issue_title, type, severity, status, address, created_at, updated_at, priority_score, responsible_role, assigned_org_name',
      )
      .in('status', rule.statuses)
      .lt('updated_at', cutoff)
      .order('priority_score', { ascending: false })
      .limit(20);
    if (rule.severities) query = query.in('severity', rule.severities);
    return query.then((res) => ({ rule, res }));
  });

  const settled = await Promise.all(queries);
  const results = [];

  for (const { rule, res } of settled) {
    if (res.error) {
      console.warn(`Escalation rule ${rule.id} query failed:`, res.error.message);
      continue;
    }
    const data = res.data;
    if (!data?.length) continue;

    results.push({
      rule_id: rule.id,
      rule_label: rule.label,
      escalation_level: rule.escalation_level,
      max_age_hours: rule.maxAgeHours,
      count: data.length,
      reports: data.map((r) => ({
        id: r.id,
        title: r.detected_issue_title || r.title || r.type,
        address: r.address,
        severity: r.severity,
        status: r.status,
        priority_score: r.priority_score,
        hours_stale: Math.round((now - new Date(r.updated_at).getTime()) / 3600000),
        responsible_role: r.responsible_role,
        assigned_org: r.assigned_org_name,
      })),
    });
  }

  return results;
}

async function requireGovernmentAdmin(request) {
  const auth = await requireAuthenticatedRequest(request);
  if (auth.profile?.role !== 'government' || auth.profile?.status !== 'active') {
    const err = new Error('Admin access required');
    err.statusCode = 403;
    err.code = CODES.FORBIDDEN;
    throw err;
  }
  return auth;
}

export const GET = withRouteInstrumentation('escalation.GET', async function GET(request) {
  const rl = await enforceRateLimit(request, { bucket: 'escalation', max: 30, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  let auth;
  try {
    auth = await requireGovernmentAdmin(request);
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Authentication required', code: error.code },
      { status: error.statusCode || 401 },
    );
  }

  try {
    const supabase = createServerSupabaseClient({ authToken: auth.token });
    const escalations = await findEscalationCandidates(supabase);

    const urgentCount = escalations
      .filter((e) => e.escalation_level === 'urgent')
      .reduce((sum, e) => sum + e.count, 0);
    const warningCount = escalations
      .filter((e) => e.escalation_level === 'warning')
      .reduce((sum, e) => sum + e.count, 0);
    const totalCount = escalations.reduce((sum, e) => sum + e.count, 0);

    return NextResponse.json(
      {
        escalations,
        summary: {
          total: totalCount,
          urgent: urgentCount,
          warning: warningCount,
          checked_at: new Date().toISOString(),
        },
      },
      { headers: rateLimitHeaders(rl) },
    );
  } catch (error) {
    const appError = toAppError(error, 'Escalation check failed');
    if (appError.statusCode >= 500)
      await captureError(error, { route: 'escalation.GET' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});

export const POST = withRouteInstrumentation('escalation.POST', async function POST(request) {
  // Tighter limit on the mutating endpoint — auto-escalation should be rare.
  const rl = await enforceRateLimit(request, { bucket: 'escalation_post', max: 5, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  let auth;
  try {
    auth = await requireGovernmentAdmin(request);
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Authentication required', code: error.code },
      { status: error.statusCode || 401 },
    );
  }

  try {
    const supabase = createServerSupabaseClient({ authToken: auth.token });
    const escalations = await findEscalationCandidates(supabase);

    // Run all urgent updates in parallel — they target distinct rows.
    // Also dedupe: if the same id already appears under another rule (rare
    // overlap, but possible), only write once.
    const urgentRules = escalations.filter((e) => e.escalation_level === 'urgent');
    const seen = new Set();
    const updates = [];
    for (const rule of urgentRules) {
      for (const report of rule.reports) {
        if (seen.has(report.id)) continue;
        seen.add(report.id);
        const comment = `[AUTO-ESCALATION] ${rule.rule_label}. Кейс без движения ${report.hours_stale}ч. Требуется немедленная реакция.`;
        updates.push(
          supabase
            .from('reports')
            .update({ partner_comment: comment, updated_at: new Date().toISOString() })
            .eq('id', report.id)
            .then(({ error }) => ({ id: report.id, ok: !error, error: error?.message }))
            .catch((err) => ({ id: report.id, ok: false, error: err.message })),
        );
      }
    }

    const outcomes = await Promise.all(updates);
    const escalatedCount = outcomes.filter((o) => o.ok).length;
    for (const o of outcomes) {
      if (!o.ok) console.warn(`Failed to escalate report ${o.id}: ${o.error}`);
    }

    return NextResponse.json(
      {
        escalations,
        auto_escalated: escalatedCount,
        checked_at: new Date().toISOString(),
      },
      { headers: rateLimitHeaders(rl) },
    );
  } catch (error) {
    const appError = toAppError(error, 'Auto-escalation failed');
    if (appError.statusCode >= 500)
      await captureError(error, { route: 'escalation.POST' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
