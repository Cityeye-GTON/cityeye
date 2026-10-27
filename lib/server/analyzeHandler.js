/**
 * Shared handler logic for /api/analyze and /api/analyze/stream.
 *
 * Both routes run the same front-half of the request — payload
 * validation, moderation pre-filter, AI configuration check, cache key —
 * and the same error mapping. This module keeps them byte-identical;
 * the routes themselves only differ in how they deliver the result
 * (single JSON body vs SSE stream).
 */

import { isConfigured, LLMTransportError } from '../../backend/src/alemServices.js';
import { buildAnalyzeContext } from './analyzeContext.js';
import { validateAnalyzePayload } from './apiValidation.js';
import { buildAnalyzeCacheKey, setCachedAnalyzeResult } from './analyzeCache.js';
import { moderateContent } from './moderation.js';
import { AppError, CODES, toAppError } from './errors.js';
import { recordPipelineRun } from './pipelineRuns.js';

/**
 * Validate the request body and build the pipeline context.
 *
 * Payload validation errors are thrown — the caller wraps them in the
 * route-specific fallback message.
 */
export async function prepareAnalyzeRequest(request) {
  const body = validateAnalyzePayload(await request.json().catch(() => ({})));
  return buildAnalyzeContext(body);
}

/**
 * Run the pre-pipeline checks: moderation pre-filter, AI configuration
 * and the cache key. Returns { moderation, cacheKey } on success or
 * { errorResponse: { status, body, error? } } when the request must be
 * rejected before the pipeline runs.
 */
export async function preflightAnalyze(context) {
  // Pre-filter: spam/abuse detection before we pay for the full pipeline.
  const moderation = await moderateContent({
    description: context.comment,
    type: context.problemType,
    image_present: context.imagePresent,
    address: context.address,
  });
  if (!moderation.allowed) {
    return {
      errorResponse: {
        status: 422,
        body: {
          error: 'Content rejected by moderation',
          moderation,
        },
      },
    };
  }

  if (!isConfigured()) {
    const err = new AppError('AI not configured', {
      statusCode: 503,
      code: CODES.AI_UNAVAILABLE,
      detail: 'Set ALEM_API_KEY (or ANTHROPIC_API_KEY for fallback) to enable the AI pipeline',
    });
    return { errorResponse: { status: err.statusCode, body: err.toJSON(), error: err } };
  }

  const cacheKey = buildAnalyzeCacheKey(context);
  return { moderation, cacheKey };
}

/**
 * Map a pipeline failure to a stable code/status so clients can
 * distinguish "AI временно лежит" from "ваш ввод плохой".
 *
 * @returns {{
 *   code: string, statusCode: number, isTransport: boolean,
 *   isBreakerOpen: boolean, appError?: AppError
 * }}
 */
export function mapAnalyzeError(error) {
  if (error instanceof LLMTransportError) {
    const isBreakerOpen = error.kind === 'breaker_open';
    const code =
      error.kind === 'timeout'
        ? CODES.AI_TIMEOUT
        : isBreakerOpen
          ? CODES.AI_UNAVAILABLE
          : CODES.UPSTREAM;
    return {
      code,
      statusCode: isBreakerOpen ? 503 : 502,
      isTransport: true,
      isBreakerOpen,
    };
  }
  const appError = toAppError(error, 'AI pipeline failed');
  return {
    code: appError.code,
    statusCode: appError.statusCode,
    isTransport: false,
    isBreakerOpen: false,
    appError,
  };
}

/**
 * Persist a successful pipeline run: cache the result and log it for the
 * admin metrics panel. Both fire-and-forget.
 */
export function finalizeAnalyze({ supabase, result, cacheKey, startedAt }) {
  void setCachedAnalyzeResult(cacheKey, result);
  void recordPipelineRun({ supabase, result, startedAt });
}
