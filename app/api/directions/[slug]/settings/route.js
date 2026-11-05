import { NextResponse } from 'next/server';
import { getDirectionModule } from '../../../../../lib/directions/modules.js';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Change rule parameters. The database decides who may and which values are valid. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'direction-settings',
    max: 20,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: direction, error } = await supabase
    .from('directions')
    .select('module')
    .eq('slug', slug)
    .maybeSingle();
  if (error || !direction) {
    return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
  }

  const actor = await resolveDirectionActor(
    request,
    getDirectionModule(direction.module)?.accountRoles ?? {},
  );
  const body = await request.json().catch(() => ({}));

  return respondToRule(
    'direction_update_settings',
    await supabase.rpc('direction_update_settings', {
      p_direction_slug: slug,
      p_changes: body?.settings ?? null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
