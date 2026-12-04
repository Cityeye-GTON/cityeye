import { NextResponse } from 'next/server';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Everyone who works in the waste cabinet.
const READ_ROLES = ['inspector', 'carrier', 'akimat', 'leader'];

/** Expected overflows and tasks at risk. Figures only: no names or photos. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveWasteActor(request, { slug });
  if (!READ_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Только для сотрудников' }, { status: 403 });
  }
  const supabase = createServiceSupabaseClient();

  try {
    const { data: direction, error } = await supabase
      .from('directions')
      .select('id')
      .eq('slug', slug)
      .eq('module', 'waste_sites')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!direction) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });

    const [forecasts, risks] = await Promise.all([
      supabase.rpc('waste_site_forecast', { p_direction_id: direction.id }),
      supabase.rpc('waste_task_risks', { p_direction_id: direction.id }),
    ]);
    const failed = forecasts.error ?? risks.error;
    if (failed) throw new Error(failed.message);

    return NextResponse.json({ sites: forecasts.data, risks: risks.data });
  } catch (error) {
    console.error('[forecast] failed:', error.message);
    return NextResponse.json({ error: 'Не удалось построить прогноз' }, { status: 500 });
  }
}
