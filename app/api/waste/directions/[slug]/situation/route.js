import { NextResponse } from 'next/server';
import { resolveWasteActor } from '../../../../../../lib/server/wasteActions.js';
import { canSeeSituation, readWasteSituation } from '../../../../../../lib/server/situationRead.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const FORBIDDEN = { error: 'Только для руководства' };
const UNAVAILABLE = { error: 'Сервис временно недоступен' };

/** Leadership only: figures for the situation screen, no personal data. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveWasteActor(request, { slug });
  // The role could not be checked (database or auth hiccup): "try again", not
  // "no access", so a wall screen keeps its figures and asks again.
  if (actor.lookupFailed) {
    return NextResponse.json(UNAVAILABLE, { status: 503, headers: NO_STORE });
  }
  // Without an account a visitor has no role at all: 401, not 403.
  if (!actor.userId && !actor.viaDemo) {
    return NextResponse.json({ error: 'Нужен вход' }, { status: 401, headers: NO_STORE });
  }
  if (!canSeeSituation(actor.role)) {
    return NextResponse.json(FORBIDDEN, { status: 403, headers: NO_STORE });
  }

  try {
    const situation = await readWasteSituation(slug);
    if (!situation) {
      return NextResponse.json(
        { error: 'Направление не найдено' },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(situation, { headers: NO_STORE });
  } catch (error) {
    console.error('[waste] situation failed:', error.message);
    return NextResponse.json(
      { error: 'Не удалось загрузить данные' },
      { status: 500, headers: NO_STORE },
    );
  }
}
