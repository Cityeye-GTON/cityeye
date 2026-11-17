import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = ['inspector', 'carrier', 'akimat', 'leader'];

/** Who a task can go to. Names only: emails stay in the akimat's staff list. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (!ALLOWED_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Доступно только сотрудникам' }, { status: 403 });
  }

  const { data, error } = await createServiceSupabaseClient()
    .from('direction_members')
    .select('user_id,profiles!inner(name,full_name,organization_name),directions!inner(slug)')
    .eq('directions.slug', slug)
    .eq('role', 'carrier');
  if (error) {
    console.error('[carriers] list failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }

  return NextResponse.json({
    items: data.map(({ user_id: id, profiles: person }) => ({
      id,
      name: person.organization_name || person.full_name || person.name || null,
    })),
  });
}
