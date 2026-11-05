import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FORBIDDEN = { error: 'Сотрудников назначает акимат' };

function canManage(actor) {
  return actor.role === 'akimat' && !actor.viaDemo;
}

/** The list holds names and emails, so it goes only to the akimat, from an account. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (!canManage(actor)) return NextResponse.json(FORBIDDEN, { status: 403 });

  const supabase = createServiceSupabaseClient();
  const { data, error } = await supabase
    .from('direction_members')
    .select('user_id,role,created_at,profiles!inner(email,name,full_name),directions!inner(slug)')
    .eq('directions.slug', slug)
    .order('created_at', { ascending: true });
  const invites = await supabase
    .from('direction_invites')
    .select('id,email,role,expires_at,directions!inner(slug)')
    .eq('directions.slug', slug)
    .eq('purpose', 'join')
    .is('used_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });

  if (error || invites.error) {
    console.error('[members] list failed:', error?.message ?? invites.error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }

  return NextResponse.json({
    items: data.map((row) => ({
      user_id: row.user_id,
      role: row.role,
      email: row.profiles.email,
      name: row.profiles.full_name || row.profiles.name || null,
      is_self: row.user_id === actor.userId,
    })),
    invites: invites.data.map(({ id, email, role, expires_at }) => ({
      id,
      email,
      role,
      expires_at,
    })),
  });
}

async function guarded(request, params) {
  const limit = await enforceRateLimit(request, {
    bucket: 'direction-members',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return { response: rateLimitResponse(limit) };

  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (!canManage(actor)) return { response: NextResponse.json(FORBIDDEN, { status: 403 }) };
  return { slug, actor, body: await request.json().catch(() => ({})) };
}

/** Add someone by email, or change their role. */
export async function POST(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  return respondToRule(
    'direction_set_member',
    await createServiceSupabaseClient().rpc('direction_set_member', {
      p_direction_slug: slug,
      p_email: typeof body?.email === 'string' ? body.email : null,
      p_role: typeof body?.role === 'string' ? body.role : null,
      p_actor_role: actor.role,
      p_actor_user_id: actor.userId,
      p_via_demo: actor.viaDemo,
    }),
  );
}

export async function DELETE(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  return respondToRule(
    'direction_remove_member',
    await createServiceSupabaseClient().rpc('direction_remove_member', {
      p_direction_slug: slug,
      p_user_id: typeof body?.user_id === 'string' ? body.user_id : null,
      p_actor_role: actor.role,
      p_actor_user_id: actor.userId,
      p_via_demo: actor.viaDemo,
    }),
  );
}
