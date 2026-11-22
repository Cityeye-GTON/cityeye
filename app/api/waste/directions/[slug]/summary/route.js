import { NextResponse } from 'next/server';
import { readWasteSummaryRows } from '../../../../../../lib/server/wasteRepository.js';
import {
  buildWasteSummary,
  DEFAULT_PERIOD_DAYS,
  PERIOD_OPTIONS,
} from '../../../../../../lib/waste/summary.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const { slug } = await params;
  const requested = Number(request.nextUrl.searchParams.get('days'));
  const days = PERIOD_OPTIONS.includes(requested) ? requested : DEFAULT_PERIOD_DAYS;
  const lang = request.nextUrl.searchParams.get('lang') === 'kk' ? 'kk' : 'ru';

  try {
    const rows = await readWasteSummaryRows(slug, days);
    if (!rows) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    return NextResponse.json({ days, ...buildWasteSummary({ ...rows, lang, days }) });
  } catch (error) {
    console.error('[waste] summary failed:', error.message);
    return NextResponse.json({ error: 'Не удалось построить сводку' }, { status: 500 });
  }
}
