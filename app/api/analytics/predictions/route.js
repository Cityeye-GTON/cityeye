import { NextResponse } from 'next/server';
import { AI_PIPELINE_ENABLED } from '../../../../lib/server/featureFlags.js';
import { readAnalyticsSource } from '../../../../lib/server/reportRepository.js';
import {
  buildStatisticalPredictions,
  generateAiForecast,
} from '../../../../backend/src/predictions.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { captureError, withRouteInstrumentation } from '../../../../lib/server/observability.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withRouteInstrumentation(
  'analytics.predictions.GET',
  async function GET(request) {
    const rl = await enforceRateLimit(request, { bucket: 'predictions', max: 10, windowSec: 60 });
    if (!rl.allowed) return rateLimitResponse(rl);

    try {
      const url = new URL(request.url);
      const withAi = AI_PIPELINE_ENABLED && url.searchParams.get('ai') !== 'false'; // default: include AI narrative

      const { reports } = await readAnalyticsSource();
      const predictions = buildStatisticalPredictions(reports);

      let aiForecast = null;
      if (withAi) {
        aiForecast = await generateAiForecast(predictions);
      }

      return NextResponse.json({
        ...predictions,
        ai_forecast: aiForecast,
      });
    } catch (error) {
      await captureError(error, { route: 'analytics.predictions.GET' }).catch(() => {});
      return NextResponse.json(
        { error: 'Failed to generate predictions', detail: error.message },
        { status: 500 },
      );
    }
  },
);
