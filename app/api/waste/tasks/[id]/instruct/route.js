import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor, respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { scrubPersonalData } from '../../../../../../lib/voice/privacy.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INSTRUCTING_ROLES = ['leader', 'akimat'];

/** The leadership's instruction on a waste task, with an optional new deadline. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'waste-instruct',
    max: 30,
    windowSec: 60,
  });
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
  if (!INSTRUCTING_ROLES.includes(actor.role)) {
    return NextResponse.json(
      { error: 'Давать поручения может руководство или акимат' },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const dueAt = typeof body?.due_at === 'string' && body.due_at ? new Date(body.due_at) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) {
    return NextResponse.json({ error: 'Неверная дата' }, { status: 400 });
  }

  // The note is shown on the task card, so phone numbers and IDs are removed.
  return respondToRule(
    'waste_leader_instruction',
    await supabase.rpc('waste_leader_instruction', {
      p_task_id: id,
      p_note: typeof body?.note === 'string' ? scrubPersonalData(body.note) : null,
      p_due_at: dueAt ? dueAt.toISOString() : null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
