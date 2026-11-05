import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A one-time link for someone who forgot their password. Shown only here, once. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'direction-reset',
    max: 10,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (actor.role !== 'akimat' || actor.viaDemo) {
    return NextResponse.json({ error: 'Сбросить пароль может акимат' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const { data, error } = await createServiceSupabaseClient().rpc('direction_create_reset', {
    p_direction_slug: slug,
    p_user_id: typeof body?.user_id === 'string' ? body.user_id : null,
    p_actor_role: actor.role,
    p_actor_user_id: actor.userId,
    p_via_demo: actor.viaDemo,
  });
  if (error) return respondToRule('direction_create_reset', { error });

  return NextResponse.json({
    expires_at: data.expires_at,
    link: `${new URL(request.url).origin}/invite/${data.token}`,
  });
}
