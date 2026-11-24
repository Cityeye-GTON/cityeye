import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { readPublicRules } from '../../../../lib/server/publicReports.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Deadlines by topic and the systemic-problem rule, for «О проекте». */
export async function GET(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-rules',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);
  try {
    return NextResponse.json(
      { territories: await readPublicRules() },
      { headers: { 'Cache-Control': 'public, max-age=300' } },
    );
  } catch (error) {
    console.error('[public] rules failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить сроки' }, { status: 500 });
  }
}
