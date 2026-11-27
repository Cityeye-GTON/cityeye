import { NextResponse } from 'next/server';
import { resolveWasteActor } from '../../../../../lib/server/wasteActions.js';
import { readWasteWorkspace } from '../../../../../lib/server/wasteRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Everyone who works in the waste cabinet; residents have the public site.
const READ_ROLES = ['inspector', 'carrier', 'akimat', 'leader'];
const FORBIDDEN = { error: 'Только для сотрудников' };

/** Staff only: tasks carry review and leadership notes, and the log. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveWasteActor(request, { slug });
  if (!READ_ROLES.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });

  try {
    const workspace = await readWasteWorkspace(slug);
    if (!workspace) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    return NextResponse.json(workspace);
  } catch (error) {
    console.error('[waste] read failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить данные' }, { status: 500 });
  }
}
