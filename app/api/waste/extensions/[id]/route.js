import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor, respondToRule } from '../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** An employee approves or refuses a carrier's request for more time. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'waste-extension',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: found } = await supabase
    .from('waste_extension_requests')
    .select('waste_tasks!inner(waste_sites!inner(direction_id))')
    .eq('id', id)
    .maybeSingle();
  if (!found) return NextResponse.json({ error: 'Просьба не найдена' }, { status: 404 });

  const actor = await resolveWasteActor(request, {
    directionId: found.waste_tasks.waste_sites.direction_id,
  });
  if (actor.viaDemo || !actor.userId) {
    return NextResponse.json({ error: 'Решать можно только из аккаунта' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  return respondToRule(
    'waste_decide_extension',
    await supabase.rpc('waste_decide_extension', {
      p_request_id: id,
      p_approve: body?.approve === true,
      p_user_id: actor.userId,
    }),
  );
}
