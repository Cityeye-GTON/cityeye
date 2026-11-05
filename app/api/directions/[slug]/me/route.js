import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The caller's role in this direction, so the interface can show the right screens. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const { role } = await resolveDirectionActor(request, { slug });
  return NextResponse.json({ role });
}
