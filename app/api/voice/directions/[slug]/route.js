import { NextResponse } from 'next/server';
import { resolveVoiceActor, VOICE_READ_ROLES } from '../../../../../lib/server/voiceActions.js';
import { readVoiceOverview } from '../../../../../lib/server/voiceRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PERIOD_OPTIONS = [7, 30, 90];
const DEFAULT_PERIOD_DAYS = 30;

const FORBIDDEN = { error: 'Только для сотрудников' };

/**
 * Staff only: the overview carries internal notes, ratings and the log.
 * Residents read /api/public/* instead.
 */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!VOICE_READ_ROLES.includes(actor.role)) {
    return NextResponse.json(FORBIDDEN, { status: 403 });
  }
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
