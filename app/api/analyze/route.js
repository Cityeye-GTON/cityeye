import { NextResponse } from 'next/server';
import { runTriagePipeline } from '../../../backend/src/aiPipeline.js';
import { createOptionalSupabaseClient } from '../../../lib/server/analyzeContext.js';
import { getCachedAnalyzeResult } from '../../../lib/server/analyzeCache.js';
import {
  enforceRateLimit,
  rateLimitResponse,
  rateLimitHeaders,
} from '../../../lib/server/rateLimit.js';
import { captureError, withRouteInstrumentation } from '../../../lib/server/observability.js';
import { CODES } from '../../../lib/server/errors.js';
import { AI_PIPELINE_ENABLED } from '../../../lib/server/featureFlags.js';
import { recordPipelineRun } from '../../../lib/server/pipelineRuns.js';
import {
  prepareAnalyzeRequest,
  preflightAnalyze,
  mapAnalyzeError,
  finalizeAnalyze,
} from '../../../lib/server/analyzeHandler.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withRouteInstrumentation('analyze.POST', async function POST(request) {
  if (!AI_PIPELINE_ENABLED) {
    return Response.json(
      { error: 'Pipeline is disabled', code: 'pipeline_disabled' },
      { status: 503 },
    );
  }

  const rl = await enforceRateLimit(request, { bucket: 'analyze', max: 20, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const startedAt = Date.now();
  let supabaseForFailureLog = null;

  try {
    const context = await prepareAnalyzeRequest(request);
    const preflight = await preflightAnalyze(context);
    if (preflight.errorResponse) {
      const { status, body, error } = preflight.errorResponse;
      if (error && status >= 500) {
        void recordPipelineRun({ supabase: null, result: null, error, startedAt });
        await captureError(error, { route: 'analyze.POST' }).catch(() => {});
      }
      return NextResponse.json(body, { status });
    }
    const { moderation, cacheKey } = preflight;

    const rlHeaders = rateLimitHeaders(rl);
    const cached = await getCachedAnalyzeResult(cacheKey);
    if (cached) {
      return NextResponse.json(cached, {
        headers: { 'x-cityeye-analyze-cache': 'hit', ...rlHeaders },
      });
    }

    const supabase = createOptionalSupabaseClient();
    supabaseForFailureLog = supabase;
    const result = await runTriagePipeline(context, supabase);
    finalizeAnalyze({ supabase, result, cacheKey, startedAt });
    return NextResponse.json({ ...result, moderation }, { headers: rlHeaders });
  } catch (error) {
    const mapped = mapAnalyzeError(error);
    if (mapped.isTransport) {
      void recordPipelineRun({ supabase: supabaseForFailureLog, result: null, error, startedAt });
      if (!mapped.isBreakerOpen)
        await captureError(error, { route: 'analyze.POST', kind: error.kind }).catch(() => {});

      return NextResponse.json(
        {
          error: 'AI pipeline failed',
          code: mapped.code,
          detail: error.message,
          // Soft fallback payload so the client UI degrades gracefully.
          detected_issue_title: 'Ошибка AI-анализа',
          type: 'other',
          severity: 'СРЕДНЕ',
          priority_score: 50,
          ai_comment: mapped.isBreakerOpen
            ? 'AI временно недоступен (защита от каскадных сбоев). Попробуйте через минуту.'
            : 'AI-пайплайн временно недоступен. Кейс принят без автоматической классификации.',
          suggested_responsible_role: 'government',
          confidence_label: 'low',
        },
        { status: mapped.statusCode },
      );
    }

    const appError = mapped.appError;
    if (appError.statusCode >= 500) {
      void recordPipelineRun({ supabase: supabaseForFailureLog, result: null, error, startedAt });
      await captureError(error, { route: 'analyze.POST' }).catch(() => {});
    }

    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
