import { NextResponse } from 'next/server';
import { readVoiceOverview } from '../../../../../lib/server/voiceRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PERIOD_OPTIONS = [7, 30, 90];
const DEFAULT_PERIOD_DAYS = 30;

/** Public: aggregates only. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const requested = Number(request.nextUrl.searchParams.get('days'));
  const days = PERIOD_OPTIONS.includes(requested) ? requested : DEFAULT_PERIOD_DAYS;

  try {
    const overview = await readVoiceOverview(slug, days);
    if (!overview) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    return NextResponse.json(overview);
  } catch (error) {
    console.error('[voice] overview failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить данные' }, { status: 500 });
  }
}
