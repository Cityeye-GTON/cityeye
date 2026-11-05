import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FORBIDDEN = { error: 'Сотрудников назначает акимат' };

async function guarded(request, params) {
  const limit = await enforceRateLimit(request, {
    bucket: 'direction-invites',
    max: 20,
    windowSec: 60,
  });
  if (!limit.allowed) return { response: rateLimitResponse(limit) };

  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (actor.role !== 'akimat' || actor.viaDemo) {
    return { response: NextResponse.json(FORBIDDEN, { status: 403 }) };
  }
  return { slug, actor, body: await request.json().catch(() => ({})) };
}

/** Create a one-time link. This is the only moment the link itself exists in the clear. */
export async function POST(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  const { data, error } = await createServiceSupabaseClient().rpc('direction_create_invite', {
    p_direction_slug: slug,
    p_email: typeof body?.email === 'string' ? body.email : null,
    p_role: typeof body?.role === 'string' ? body.role : null,
    p_actor_role: actor.role,
    p_actor_user_id: actor.userId,
    p_via_demo: actor.viaDemo,
  });
  if (error) return respondToRule('direction_create_invite', { error });

  return NextResponse.json({
    id: data.id,
    expires_at: data.expires_at,
    link: `${new URL(request.url).origin}/invite/${data.token}`,
  });
}

export async function DELETE(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  return respondToRule(
    'direction_revoke_invite',
    await createServiceSupabaseClient().rpc('direction_revoke_invite', {
      p_direction_slug: slug,
      p_invite_id: typeof body?.id === 'string' ? body.id : null,
      p_actor_role: actor.role,
      p_actor_user_id: actor.userId,
      p_via_demo: actor.viaDemo,
    }),
  );
}
