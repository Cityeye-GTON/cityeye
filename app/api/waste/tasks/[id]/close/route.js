import { NextResponse } from 'next/server';
import { comparePhotoComposite } from '../../../../../../backend/src/alemServices.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor, respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { interpretPhotoCheck } from '../../../../../../lib/waste/rules.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_COMPOSITE_CHARS = 2_000_000;

/** A failed or missing check is never an error: the employee just has no hint. */
async function runPhotoCheck(composite) {
  const valid =
    typeof composite === 'string' &&
    composite.startsWith('data:image/jpeg;base64,') &&
    composite.length <= MAX_COMPOSITE_CHARS;
  if (!valid) return { check: 'unavailable', note: null };

  try {
    const answer = await comparePhotoComposite(composite);
    return { check: interpretPhotoCheck(answer), note: answer?.reasoning ?? null };
  } catch (error) {
    console.warn('[waste] photo check failed:', error.message);
    return { check: 'unavailable', note: null };
  }
}

/**
 * A carrier sends the "after" photo. Every task then waits for an employee.
 * The database only accepts this from the server, so the role and the photo
 * check result here can't be forged by a client.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'waste-close', max: 10, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  // Checked first so nobody can spend the paid photo check without a role.
  const { id } = await params;
  const { data: task } = await createServiceSupabaseClient()
    .from('waste_tasks')
    .select('assignee_id,waste_sites!inner(direction_id)')
    .eq('id', id)
    .maybeSingle();

  const actor = await resolveWasteActor(request, { directionId: task?.waste_sites?.direction_id });
  if (actor.role === 'resident') {
    return NextResponse.json(
      { error: 'Закрыть задание может перевозчик или сотрудник' },
      { status: 403 },
    );
  }
  // A task given to one carrier can't be closed by another. Staff can always close it.
  if (
    actor.role === 'carrier' &&
    !actor.viaDemo &&
    task?.assignee_id &&
    task.assignee_id !== actor.userId
  ) {
    return NextResponse.json(
      { error: 'Это задание назначено другому перевозчику' },
      { status: 403 },
    );
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Сервер не настроен' }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  const { check, note } = await runPhotoCheck(body?.composite);

  const result = await createServiceSupabaseClient().rpc('waste_close_task', {
    p_task_id: id,
    p_after_photo_url: body?.after_photo_url ?? null,
    p_photo_check: check,
    p_photo_check_note: typeof note === 'string' ? note : null,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
  });
  return respondToRule('waste_close_task', result);
}
