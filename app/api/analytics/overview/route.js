import { NextResponse } from 'next/server';
import { buildAnalyticsOverview } from '../../../../backend/src/analytics.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { readAnalyticsSource } from '../../../../lib/server/reportRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'analytics-overview',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  try {
    const { reports, summary, source } = await readAnalyticsSource();
    const overview = buildAnalyticsOverview(reports);
    return NextResponse.json({
      ...overview,
      ...summary,
      source,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Failed to build analytics overview',
        detail: error.message,
      },
      { status: 500 },
    );
  }
}
