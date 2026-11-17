import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Reading only: deciding stays with inspectors and the akimat, in the database.
const STAFF_ROLES = ['inspector', 'akimat', 'leader'];

/** Carriers' requests for more time that still wait for a decision. Staff only. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (!STAFF_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Доступно только сотрудникам' }, { status: 403 });
  }

  const { data, error } = await createServiceSupabaseClient()
    .from('waste_extension_requests')
    .select(
      'id,task_id,hours,reason,created_at,waste_tasks!inner(waste_sites!inner(directions!inner(slug)))',
    )
    .eq('status', 'pending')
    .eq('waste_tasks.waste_sites.directions.slug', slug)
    .order('created_at', { ascending: true });
  if (error) {
    console.error('[extensions] list failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }

  return NextResponse.json({
    items: data.map(({ waste_tasks: _task, ...item }) => item),
  });
}
