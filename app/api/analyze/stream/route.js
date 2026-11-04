import { runTriagePipeline } from '../../../../backend/src/aiPipeline.js';
import { createOptionalSupabaseClient } from '../../../../lib/server/analyzeContext.js';
import { getCachedAnalyzeResult } from '../../../../lib/server/analyzeCache.js';
import {
  enforceRateLimit,
  rateLimitResponse,
  rateLimitHeaders,
} from '../../../../lib/server/rateLimit.js';
import { captureError, withRouteInstrumentation } from '../../../../lib/server/observability.js';
import { CODES, toAppError } from '../../../../lib/server/errors.js';
import { AI_PIPELINE_ENABLED } from '../../../../lib/server/featureFlags.js';
import { recordPipelineRun } from '../../../../lib/server/pipelineRuns.js';
import {
  prepareAnalyzeRequest,
  preflightAnalyze,
  mapAnalyzeError,
  finalizeAnalyze,
} from '../../../../lib/server/analyzeHandler.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function writeSse(event, payload) {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export const POST = withRouteInstrumentation('analyze.stream.POST', async function POST(request) {
  if (!AI_PIPELINE_ENABLED) {
    return Response.json(
      { error: 'Pipeline is disabled', code: 'pipeline_disabled' },
      { status: 503 },
    );
  }

  const rl = await enforceRateLimit(request, { bucket: 'analyze', max: 20, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  let context;
  try {
    context = await prepareAnalyzeRequest(request);
  } catch (error) {
    const appError = toAppError(error, 'Invalid analyze payload');
    return Response.json(appError.toJSON(), { status: appError.statusCode });
  }

  const preflight = await preflightAnalyze(context);
  if (preflight.errorResponse) {
    return Response.json(preflight.errorResponse.body, { status: preflight.errorResponse.status });
  }
  const { cacheKey } = preflight;

  const encoder = new TextEncoder();
  // AbortController fires when the client disconnects (ReadableStream
  // cancel callback) or when we propagate the request signal — pipeline
  // checks this between steps and bails early.
  const abortCtrl = new AbortController();
  if (request.signal) {
    if (request.signal.aborted) abortCtrl.abort();
    else request.signal.addEventListener('abort', () => abortCtrl.abort(), { once: true });
  }

  const startedAt = Date.now();
  let supabaseForFailureLog = null;

  const stream = new ReadableStream({
    async start(controller) {
      const cached = await getCachedAnalyzeResult(cacheKey);
      if (cached) {
        controller.enqueue(
          encoder.encode(
            writeSse('pipeline_completed', {
              step: 'pipeline',
              state: 'pipeline_completed',
              cached: true,
            }),
          ),
        );
        controller.enqueue(encoder.encode(writeSse('result', cached)));
        controller.close();
        return;
      }

      const sendProgress = (event) => {
        const eventName =
          event.state === 'step_started'
            ? 'step_started'
            : event.state === 'step_failed'
              ? 'step_failed'
              : event.state === 'pipeline_completed'
                ? 'pipeline_completed'
                : 'step_completed';

        controller.enqueue(encoder.encode(writeSse(eventName, event)));
      };

      // Heartbeat: SSE comments every 10s. Keeps proxies/load balancers
      // from killing the connection during long pipeline steps and gives
      // the client a clear signal that we're alive vs dead.
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          /* connection already closed */
        }
      }, 10_000);

      try {
        const supabase = createOptionalSupabaseClient();
        supabaseForFailureLog = supabase;
        const result = await runTriagePipeline(context, supabase, {
          onProgress: sendProgress,
          signal: abortCtrl.signal,
        });
        finalizeAnalyze({ supabase, result, cacheKey, startedAt });
        controller.enqueue(encoder.encode(writeSse('result', result)));
      } catch (error) {
        if (error?.aborted) {
          // Client disconnected — silent close, no error event.
          return;
        }
        void recordPipelineRun({ supabase: supabaseForFailureLog, result: null, error, startedAt });
        const { code, statusCode } = mapAnalyzeError(error);

        if (statusCode >= 500 && code !== CODES.AI_UNAVAILABLE) {
          await captureError(error, {
            route: 'analyze.stream',
            phase: 'pipeline',
            kind: error.kind,
          }).catch(() => {});
        }

        controller.enqueue(
          encoder.encode(
            writeSse('step_failed', {
              step: 'pipeline',
              state: 'step_failed',
              error: error.message,
              code,
            }),
          ),
        );
        controller.enqueue(
          encoder.encode(
            writeSse('error', {
              error: 'AI pipeline failed',
              code,
              status: statusCode,
              detail: error.message,
            }),
          ),
        );
      } finally {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      // Browser/proxy dropped the connection — propagate to pipeline.
      abortCtrl.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...rateLimitHeaders(rl),
    },
  });
});
