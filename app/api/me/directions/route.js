import { NextResponse } from 'next/server';
import { requireAuthenticatedRequest } from '../../../../lib/server/requestAuth.js';
import { createServiceSupabaseClient } from '../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The directions this account works in, so signing in can lead straight there. */
export async function GET(request) {
  try {
    const { profile, demo } = await requireAuthenticatedRequest(request);
    if (demo || profile.status !== 'active') return NextResponse.json({ items: [] });

    const { data, error } = await createServiceSupabaseClient()
      .from('direction_members')
      .select('role,directions!inner(slug)')
      .eq('user_id', profile.id);
    if (error) throw new Error(error.message);

    return NextResponse.json({
      items: data.map((row) => ({ slug: row.directions.slug, role: row.role })),
    });
  } catch (error) {
    if (error.statusCode === 401 || error.statusCode === 403) {
      return NextResponse.json({ items: [] }, { status: error.statusCode });
    }
    console.error('[me] directions failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}
