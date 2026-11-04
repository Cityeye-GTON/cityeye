import { NextResponse } from 'next/server';
import { readWasteWorkspace } from '../../../../../lib/server/wasteRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request, { params }) {
  const { slug } = await params;

  try {
    const workspace = await readWasteWorkspace(slug);
    if (!workspace) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    return NextResponse.json(workspace);
  } catch (error) {
    console.error('[waste] read failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить данные' }, { status: 500 });
  }
}
