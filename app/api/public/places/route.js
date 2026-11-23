import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { readPublicPlaces } from '../../../../lib/server/publicReports.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Territories of the residents' site and the places to pick in each. */
export async function GET(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-places',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);
  try {
    return NextResponse.json({ territories: await readPublicPlaces() });
  } catch (error) {
    console.error('[public] places failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить населённые пункты' }, { status: 500 });
  }
}
