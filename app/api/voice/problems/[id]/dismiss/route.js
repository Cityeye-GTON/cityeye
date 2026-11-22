import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { scrubPersonalData } from '../../../../../../lib/voice/privacy.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DISMISSING_ROLES = ['operator', 'akimat'];

/** Dismiss a systemic problem that is not real. A person decides, with a reason. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-dismiss',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: problem } = await supabase
    .from('voice_problems')
    .select('direction_id')
    .eq('id', id)
    .maybeSingle();

  const actor = await resolveVoiceActor(request, { directionId: problem?.direction_id });
  if (!DISMISSING_ROLES.includes(actor.role)) {
    return NextResponse.json(
      { error: 'Отклонить проблему может оператор или акимат' },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const result = await supabase.rpc('voice_dismiss_problem', {
    p_problem_id: id,
    p_reason: typeof body?.reason === 'string' ? scrubPersonalData(body.reason) : null,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
  });
  return respondToRule('voice_dismiss_problem', result);
}
