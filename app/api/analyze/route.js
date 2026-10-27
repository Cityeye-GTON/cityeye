import { NextResponse } from 'next/server';
import { runTriagePipeline } from '../../../backend/src/aiPipeline.js';
import { isConfigured, LLMTransportError } from '../../../backend/src/alemServices.js';
import { buildAnalyzeContext, createOptionalSupabaseClient } from '../../../lib/server/analyzeContext.js';
import { validateAnalyzePayload } from '../../../lib/server/apiValidation.js';
import {
  buildAnalyzeCacheKey,
  getCachedAnalyzeResult,
  setCachedAnalyzeResult,
} from '../../../lib/server/analyzeCache.js';
import { enforceRateLimit, rateLimitResponse, rateLimitHeaders } from '../../../lib/server/rateLimit.js';
import { moderateContent } from '../../../lib/server/moderation.js';
import { captureError, withRouteInstrumentation } from '../../../lib/server/observability.js';
import { AppError, CODES, toAppError } from '../../../lib/server/errors.js';
import { recordPipelineRun } from '../../../lib/server/pipelineRuns.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withRouteInstrumentation('analyze.POST', async function POST(request) {
  const rl = await enforceRateLimit(request, { bucket: 'analyze', max: 20, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const startedAt = Date.now();
  let supabaseForFailureLog = null;

  try {
    const body = validateAnalyzePayload(await request.json().catch(() => ({})));
    const context = buildAnalyzeContext(body);

    // Pre-filter: spam/abuse detection before we pay for the full pipeline.
    const moderation = await moderateContent({
      description: context.comment,
      type: context.problemType,
      image_present: context.imagePresent,
      address: context.address,
    });
    if (!moderation.allowed) {
      return NextResponse.json(
        {
          error: 'Content rejected by moderation',
          moderation,
        },
        { status: 422 }
      );
    }

    const cacheKey = buildAnalyzeCacheKey(context);

    if (!isConfigured()) {
      throw new AppError('AI not configured', {
        statusCode: 503,
        code: CODES.AI_UNAVAILABLE,
        detail: 'Set ALEM_API_KEY (or ANTHROPIC_API_KEY for fallback) to enable the AI pipeline',
      });
    }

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
    void setCachedAnalyzeResult(cacheKey, result);
    void recordPipelineRun({ supabase, result, startedAt });
    return NextResponse.json({ ...result, moderation }, { headers: rlHeaders });
  } catch (error) {
    // Map transport-level upstream failures to a stable code so clients
    // can distinguish "AI временно лежит" from "ваш ввод плохой".
    if (error instanceof LLMTransportError) {
      const isBreakerOpen = error.kind === 'breaker_open';
      const code = error.kind === 'timeout' ? CODES.AI_TIMEOUT
        : isBreakerOpen ? CODES.AI_UNAVAILABLE
        : CODES.UPSTREAM;

      void recordPipelineRun({ supabase: supabaseForFailureLog, result: null, error, startedAt });
      if (!isBreakerOpen) await captureError(error, { route: 'analyze.POST', kind: error.kind }).catch(() => {});

      return NextResponse.json({
        error: 'AI pipeline failed',
        code,
        detail: error.message,
        // Soft fallback payload so the client UI degrades gracefully.
        detected_issue_title: 'Ошибка AI-анализа',
        type: 'other',
        severity: 'СРЕДНЕ',
        priority_score: 50,
        ai_comment: isBreakerOpen
          ? 'AI временно недоступен (защита от каскадных сбоев). Попробуйте через минуту.'
          : 'AI-пайплайн временно недоступен. Кейс принят без автоматической классификации.',
        suggested_responsible_role: 'government',
        confidence_label: 'low',
      }, { status: isBreakerOpen ? 503 : 502 });
    }

    const appError = toAppError(error, 'AI pipeline failed');
    if (appError.statusCode >= 500) {
      void recordPipelineRun({ supabase: supabaseForFailureLog, result: null, error, startedAt });
      await captureError(error, { route: 'analyze.POST' }).catch(() => {});
    }

    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
