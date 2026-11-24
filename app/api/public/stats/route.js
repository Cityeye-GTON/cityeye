import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { readPublicStats } from '../../../../lib/server/publicStats.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9-]{1,64}$/;
const PLACE = /^[A-Za-z0-9_-]{1,64}$/;

/** The 30-day numbers of a territory (and a place in it) for the residents' site. */
export async function GET(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-stats',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const params = request.nextUrl.searchParams;
  const territory = params.get('territory') ?? '';
  const place = params.get('place') ?? '';
  if (!SLUG.test(territory)) {
    return NextResponse.json({ error: 'Территория не найдена' }, { status: 404 });
  }
  if (place && !PLACE.test(place)) {
    return NextResponse.json({ error: 'Неизвестное место' }, { status: 400 });
  }
  try {
    const stats = await readPublicStats(territory, place || undefined);
    if (!stats) return NextResponse.json({ error: 'Территория не найдена' }, { status: 404 });
    if (stats.unknownPlace) {
      return NextResponse.json({ error: 'Место не найдено' }, { status: 404 });
    }
    // The server remembers the data for a minute; browsers and proxies keep nothing,
    // so a resident sees their new report as soon as the server does.
    return NextResponse.json(stats, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[public] stats failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить цифры' }, { status: 500 });
  }
}
