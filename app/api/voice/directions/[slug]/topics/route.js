import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Add a topic, or change one when `id` is given. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-directory',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  const body = await request.json().catch(() => ({}));

  return respondToRule(
    'voice_save_topic',
    await createServiceSupabaseClient().rpc('voice_save_topic', {
      p_direction_slug: slug,
      p_topic_id: body?.id ?? null,
      p_name: body?.name ?? null,
      p_name_kk: typeof body?.name_kk === 'string' ? body.name_kk : null,
      p_service_id: body?.service_id ?? null,
      p_is_active: typeof body?.is_active === 'boolean' ? body.is_active : null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
