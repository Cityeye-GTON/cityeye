import { NextResponse } from 'next/server';
import { buildAssistantResponse } from '../../../lib/server/assistantService.js';
import { validateAssistantPayload } from '../../../lib/server/apiValidation.js';
import {
  enforceRateLimit,
  rateLimitResponse,
  rateLimitHeaders,
} from '../../../lib/server/rateLimit.js';
import { captureError, withRouteInstrumentation } from '../../../lib/server/observability.js';
import { CODES, toAppError } from '../../../lib/server/errors.js';
import { LLMTransportError } from '../../../backend/src/alemServices.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withRouteInstrumentation('assistant.POST', async function POST(request) {
  const rl = await enforceRateLimit(request, { bucket: 'assistant', max: 30, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  try {
    const body = validateAssistantPayload(await request.json().catch(() => ({})));
    const result = await buildAssistantResponse(body);
    return NextResponse.json(result, { headers: rateLimitHeaders(rl) });
  } catch (error) {
    if (error instanceof LLMTransportError) {
      const isBreakerOpen = error.kind === 'breaker_open';
      const code =
        error.kind === 'timeout'
          ? CODES.AI_TIMEOUT
          : isBreakerOpen
            ? CODES.AI_UNAVAILABLE
            : CODES.UPSTREAM;
      if (!isBreakerOpen)
        await captureError(error, { route: 'assistant.POST', kind: error.kind }).catch(() => {});
      return NextResponse.json(
        { error: 'Assistant temporarily unavailable', code, detail: error.message },
        { status: isBreakerOpen ? 503 : 502 },
      );
    }

    const appError = toAppError(error, 'Assistant request failed');
    if (appError.statusCode >= 500) {
      await captureError(error, { route: 'assistant.POST' }).catch(() => {});
    }
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
