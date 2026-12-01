import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../lib/server/wasteActions.js';
import { VOICE_READ_ROLES } from '../../../../../lib/server/voiceActions.js';
import { validateLevels } from '../../../../../lib/directions/escalationLevels.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF_ROLES = ['inspector', 'akimat'];
const FORBIDDEN = { error: 'Доступно только сотрудникам' };
const ENTITIES = ['waste_task', 'voice_problem'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Levels of the direction, or the messages already sent for one task or problem. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  const supabase = createServiceSupabaseClient();
  const query = new URL(request.url).searchParams;
  const entity = query.get('entity');

  // Settings: responsible staff. Step history: everyone who sees the card.
  const allowed = entity === 'voice_problem' ? VOICE_READ_ROLES : STAFF_ROLES;
  if (!allowed.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });

  if (!entity) {
    const { data, error } = await supabase.rpc('escalation_get_levels', {
      p_direction_slug: slug,
    });
    if (error) return respondToRule('escalation_get_levels', { error });
    return NextResponse.json({ levels: data });
  }

  const id = query.get('id') ?? '';
  if (!ENTITIES.includes(entity) || !UUID.test(id)) {
    return NextResponse.json({ error: 'Укажите задачу или обращение' }, { status: 400 });
  }

  try {
    const steps = await readSteps(supabase, slug, entity, id);
    if (!steps) return NextResponse.json({ error: 'Не найдено' }, { status: 404 });
    return NextResponse.json({ steps });
  } catch (readError) {
    console.error('[escalation] steps read failed:', readError.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}

async function readSteps(supabase, slug, entity, id) {
  const { data: direction, error: directionError } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();
  if (directionError) throw new Error(directionError.message);
  if (!direction) return null;

  let cycle;
  if (entity === 'waste_task') {
    const { data, error } = await supabase
      .from('waste_tasks')
      .select('escalation_cycle, waste_sites!inner(direction_id)')
      .eq('id', id)
      .eq('waste_sites.direction_id', direction.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    cycle = data?.escalation_cycle;
  } else {
    const { data, error } = await supabase
      .from('voice_problems')
      .select('escalation_cycle')
      .eq('id', id)
      .eq('direction_id', direction.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    cycle = data?.escalation_cycle;
  }
  if (cycle == null) return null;

  const [stepsResult, levelsResult] = await Promise.all([
    supabase
      .from('escalation_steps')
      .select('level, sent_at, recipients, cycle')
      .eq('entity_type', entity)
      .eq('entity_id', id)
      .eq('direction_id', direction.id)
      .eq('cycle', cycle)
      .order('level', { ascending: true }),
    supabase.from('escalation_levels').select('level, name').eq('direction_id', direction.id),
  ]);
  if (stepsResult.error) throw new Error(stepsResult.error.message);
  if (levelsResult.error) throw new Error(levelsResult.error.message);

  const names = new Map((levelsResult.data ?? []).map((row) => [row.level, row.name]));
  return (stepsResult.data ?? []).map((row) => ({
    level: row.level,
    name: names.get(row.level) ?? null,
    sent_at: row.sent_at,
    recipients: row.recipients,
    cycle: row.cycle,
  }));
}

async function guarded(request, params) {
  const limit = await enforceRateLimit(request, {
    bucket: 'escalation-settings',
    max: 20,
    windowSec: 60,
  });
  if (!limit.allowed) return { response: rateLimitResponse(limit) };

  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  const body = await request.json().catch(() => ({}));
  return { slug, actor, body };
}

/** Save the levels. The database decides who may and checks the values again. */
export async function PUT(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  const checked = validateLevels(body?.levels);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  return respondToRule(
    'escalation_update_levels',
    await createServiceSupabaseClient().rpc('escalation_update_levels', {
      p_direction_slug: slug,
      p_levels: checked.levels,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}

/** Remove one connected chat from a level. */
export async function DELETE(request, { params }) {
  const { response, slug, actor, body } = await guarded(request, params);
  if (response) return response;

  return respondToRule(
    'escalation_remove_recipient',
    await createServiceSupabaseClient().rpc('escalation_remove_recipient', {
      p_direction_slug: slug,
      p_level: Number.isInteger(body?.level) ? body.level : null,
      p_recipient: typeof body?.recipient === 'string' ? body.recipient : null,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
