import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Add a service, or change one when `id` is given. */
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
    'voice_save_service',
    await createServiceSupabaseClient().rpc('voice_save_service', {
      p_direction_slug: slug,
      p_service_id: body?.id ?? null,
      p_name: body?.name ?? null,
      p_name_kk: typeof body?.name_kk === 'string' ? body.name_kk : null,
      p_deadline_days: Number.isInteger(body?.deadline_days) ? body.deadline_days : null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
