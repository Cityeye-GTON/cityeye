/**
 * Fire-and-forget recorder for ai_pipeline_runs.
 *
 * Called from /api/analyze after runTriagePipeline returns. Failures are
 * swallowed: triage already succeeded, the user must not see a 500 because
 * the analytics table is missing or unreachable.
 */

import { createServiceSupabaseClient } from './supabaseServer.js';

function severityToken(label) {
  if (!label) return null;
  const s = String(label).toLowerCase();
  if (s.includes('крит') || s === 'critical') return 'critical';
  if (s.includes('выс') || s === 'high') return 'high';
  if (s.includes('низ') || s === 'low') return 'low';
  if (s.includes('сред') || s === 'medium') return 'medium';
  return s.slice(0, 16);
}

export async function recordPipelineRun({
  supabase,
  result,
  reportId = null,
  error = null,
  startedAt = null,
}) {
  if (!supabase) return;
  if (!result && !error) return;
  try {
    // The table is closed to the public key the pipeline itself uses.
    const db = createServiceSupabaseClient();
    const usage = result?.ai_usage || {};
    const budget = result?.pipeline_budget || {};
    const totalMs = Number(result?.pipeline_latency_ms) || (startedAt ? Date.now() - startedAt : 0);

    const row = {
      report_id: reportId,
      total_ms: totalMs,
      deadline_ms: budget.total_ms ?? null,
      deadline_exceeded: !!budget.exceeded,
      classifier_source: result?.classifier_source || null,
      ai_route: result?.suggested_responsible_role || null,
      severity: severityToken(result?.severity),
      priority_score: Number.isFinite(result?.priority_score) ? result.priority_score : null,
      confidence_score: result?.explainability?.confidence_score ?? null,
      prompt_tokens: usage.prompt_tokens || 0,
      completion_tokens: usage.completion_tokens || 0,
      total_tokens: usage.total_tokens || 0,
      llm_calls: usage.total_calls || 0,
      fallback_used: !!usage.fallback_used,
      providers: usage.providers && usage.providers.length ? usage.providers : null,
      steps: result?.ai_pipeline_trace || null,
      budget_snapshot: budget && Object.keys(budget).length ? budget : null,
      error: error ? String(error.message || error).slice(0, 500) : null,
      // `kind` is the classifier from LLMTransportError (timeout, breaker_open,
      // network, server, rate_limit, client). Stored as a metadata blob so we
      // don't need a schema migration; admin/metrics can read jsonb.
      error_meta: error
        ? {
            kind: error.kind || null,
            status: error.status ?? null,
            name: error.name || null,
            aborted: !!error.aborted,
          }
        : null,
    };

    let { error: insertError } = await db.from('ai_pipeline_runs').insert(row);

    // If the new error_meta column hasn't been migrated yet, retry without
    // it. This keeps the recorder working through deploy → migrate gaps.
    if (insertError && /column .*error_meta.* does not exist/i.test(insertError.message || '')) {
      const { error_meta: _drop, ...legacyRow } = row;
      void _drop;
      ({ error: insertError } = await db.from('ai_pipeline_runs').insert(legacyRow));
    }

    if (
      insertError &&
      !/relation .* does not exist|ai_pipeline_runs/i.test(insertError.message || '')
    ) {
      console.warn('[pipelineRuns] insert failed:', insertError.message);
    }
  } catch (err) {
    console.warn('[pipelineRuns] insert threw:', err?.message || err);
  }
}
