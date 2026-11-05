import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor, respondToRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Give a task to a carrier, or take it off them with a null id. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'waste-assign', max: 30, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: task } = await supabase
    .from('waste_tasks')
    .select('waste_sites!inner(direction_id)')
    .eq('id', id)
    .maybeSingle();
  if (!task) return NextResponse.json({ error: 'Задание не найдено' }, { status: 404 });

  const actor = await resolveWasteActor(request, { directionId: task.waste_sites.direction_id });
  const body = await request.json().catch(() => ({}));

  return respondToRule(
    'waste_assign_task',
    await supabase.rpc('waste_assign_task', {
      p_task_id: id,
      p_assignee_id: typeof body?.assignee_id === 'string' ? body.assignee_id : null,
      p_actor_role: actor.role,
      p_actor_user_id: actor.userId,
      p_via_demo: actor.viaDemo,
    }),
  );
}
