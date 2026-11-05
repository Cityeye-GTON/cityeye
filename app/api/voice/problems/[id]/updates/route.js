import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { scrubPersonalData } from '../../../../../../lib/voice/privacy.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Take a problem on, or add a comment. Shown publicly, so it goes through scrubbing. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'voice-update', max: 30, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: problem } = await supabase
    .from('voice_problems')
    .select('direction_id')
    .eq('id', id)
    .maybeSingle();

  const actor = await resolveVoiceActor(request, { directionId: problem?.direction_id });
  const body = await request.json().catch(() => ({}));

  return respondToRule(
    'voice_add_problem_update',
    await supabase.rpc('voice_add_problem_update', {
      p_problem_id: id,
      p_note: typeof body?.note === 'string' ? scrubPersonalData(body.note) : null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
