import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { routingRefusal } from '../../../../../../lib/voice/routing.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// «Кому передавать» sits in «Настройки», which only akimat opens. A demo
// visitor may look but never change: the rules route real problems. The
// database checks the same before a change (voice_routing_set_rule).
function refuse(refusal) {
  return NextResponse.json({ error: refusal.error }, { status: refusal.status });
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readDirectionId(supabase, slug) {
  const { data, error } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .eq('module', 'district_voice')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

/** Rules, active topics, districts and services of the direction: the table and its choices. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  const refusal = routingRefusal(actor, { reading: true });
  if (refusal) return refuse(refusal);

  try {
    const supabase = createServiceSupabaseClient();
    const directionId = await readDirectionId(supabase, slug);
    if (!directionId) {
      return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    }
    const [rules, topics, districts, services] = await Promise.all([
      supabase
        .from('voice_routing_rules')
        .select('topic_id,district_id,service_id')
        .eq('direction_id', directionId),
      supabase
        .from('voice_topics')
        .select('id,name,name_kk,service_id,sort_order')
        .eq('direction_id', directionId)
        .eq('is_active', true)
        .order('sort_order')
        .order('name'),
      supabase
        .from('voice_districts')
        .select('id,name,name_kk,sort_order')
        .eq('direction_id', directionId)
        .order('sort_order')
        .order('name'),
      supabase
        .from('voice_services')
        .select('id,name,name_kk,deadline_days')
        .eq('direction_id', directionId)
        .order('name'),
    ]);
    for (const result of [rules, topics, districts, services]) {
      if (result.error) throw new Error(result.error.message);
    }
    return NextResponse.json(
      {
        rules: rules.data ?? [],
        topics: topics.data ?? [],
        districts: districts.data ?? [],
        services: services.data ?? [],
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[voice] routing rules failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}

/** Set one cell: `{topicId, districtId, serviceId}`; `serviceId: null` → the topic's service. */
export async function PUT(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-routing',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  const refusal = routingRefusal(actor);
  if (refusal) return refuse(refusal);

  const body = await request.json().catch(() => ({}));
  const topicId = typeof body?.topicId === 'string' ? body.topicId : '';
  const districtId = typeof body?.districtId === 'string' ? body.districtId : '';
  const serviceId = body?.serviceId ?? null;
  if (
    !UUID.test(topicId) ||
    !UUID.test(districtId) ||
    (serviceId !== null && (typeof serviceId !== 'string' || !UUID.test(serviceId)))
  ) {
    return NextResponse.json({ error: 'Укажите тему, район и службу' }, { status: 400 });
  }

  // The function checks that the topic, district and service are of this direction.
  return respondToRule(
    'voice_routing_set_rule',
    await createServiceSupabaseClient().rpc('voice_routing_set_rule', {
      p_direction_slug: slug,
      p_topic_id: topicId,
      p_district_id: districtId,
      p_service_id: serviceId,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
