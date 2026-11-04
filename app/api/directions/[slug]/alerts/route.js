import { NextResponse } from 'next/server';
import { readOverdueCount } from '../../../../../lib/server/directionAlerts.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request, { params }) {
  const { slug } = await params;

  try {
    const overdue = await readOverdueCount(slug);
    if (overdue === null) {
      return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    }
    return NextResponse.json({ overdue });
  } catch (error) {
    console.error('[directions] alerts failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}
