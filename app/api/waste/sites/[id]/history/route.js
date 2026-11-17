import { NextResponse } from 'next/server';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = ['inspector', 'carrier', 'akimat', 'leader'];
const HISTORY_LIMIT = 30;

/** What has been reported about a site, newest first. */
export async function GET(request, { params }) {
  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: site } = await supabase
    .from('waste_sites')
    .select('direction_id')
    .eq('id', id)
    .maybeSingle();
  if (!site) return NextResponse.json({ error: 'Площадка не найдена' }, { status: 404 });

  const actor = await resolveWasteActor(request, { directionId: site.direction_id });
  if (!ALLOWED_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Доступно только сотрудникам' }, { status: 403 });
  }

  const { data, error } = await supabase
    .from('waste_status_reports')
    .select('id,status,reporter_role,photo_url,created_at')
    .eq('site_id', id)
    .order('created_at', { ascending: false })
    .limit(HISTORY_LIMIT);
  if (error) {
    console.error('[site history] failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
  return NextResponse.json({ items: data });
}
