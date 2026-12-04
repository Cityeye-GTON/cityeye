import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { REVIEW_ROLES, sortReviewQueue } from '../../../../../../lib/voice/topicReview.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FORBIDDEN = { error: 'Проверить тему может оператор или акимат' };
const NOT_FOUND = { error: 'Обращение не найдено' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUEUE_LIMIT = 200;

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

/**
 * Appeals of this direction whose topic waits for a check, oldest first.
 * The same fields the appeals screen already shows, plus the public number.
 */
async function readQueue(supabase, directionId, { demoOnly }) {
  let query = supabase
    .from('voice_appeals')
    .select('id,topic_id,topic_confidence,district_id,address,body,created_at,photo_url')
    .eq('direction_id', directionId)
    .eq('topic_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(QUEUE_LIMIT);
  if (demoOnly) query = query.eq('is_demo', true);
  const { data: appeals, error } = await query;
  if (error) throw new Error(error.message);
  if (!appeals?.length) return [];

  const ids = appeals.map((appeal) => appeal.id);
  const districtIds = [...new Set(appeals.map((appeal) => appeal.district_id).filter(Boolean))];
  const [tickets, districts] = await Promise.all([
    supabase
      .from('public_tickets')
      .select('code,ref_id')
      .eq('kind', 'voice_appeal')
      .in('ref_id', ids),
    districtIds.length
      ? supabase.from('voice_districts').select('id,name').in('id', districtIds)
      : Promise.resolve({ data: [] }),
  ]);
  if (tickets.error) throw new Error(tickets.error.message);
  if (districts.error) throw new Error(districts.error.message);

  const codes = new Map((tickets.data ?? []).map((row) => [row.ref_id, row.code]));
  const names = new Map((districts.data ?? []).map((row) => [row.id, row.name]));
  return sortReviewQueue(
    appeals.map((appeal) => ({
      id: appeal.id,
      code: codes.get(appeal.id) ?? null,
      created_at: appeal.created_at,
      body: appeal.body,
      address: appeal.address,
      district_id: appeal.district_id,
      district: names.get(appeal.district_id) ?? null,
      topic_id: appeal.topic_id,
      topic_confidence: appeal.topic_confidence,
      photo_url: appeal.photo_url,
    })),
  );
}

export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!REVIEW_ROLES.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });

  try {
    const supabase = createServiceSupabaseClient();
    const directionId = await readDirectionId(supabase, slug);
    if (!directionId) {
      return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    }
    const appeals = await readQueue(supabase, directionId, { demoOnly: actor.viaDemo });
    return NextResponse.json({ appeals }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[voice] topic review failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}

/**
 * Confirm or change the topic. The database function takes no direction, so
 * the appeal is checked here to belong to the direction in the address: the
 * caller's role is their role in that direction only.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-topic-review',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!REVIEW_ROLES.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const appealId = typeof body?.appealId === 'string' ? body.appealId : '';
  const topicId = typeof body?.topicId === 'string' ? body.topicId : '';
  if (!UUID.test(appealId) || !UUID.test(topicId)) {
    return NextResponse.json({ error: 'Укажите обращение и тему' }, { status: 400 });
  }

  const supabase = createServiceSupabaseClient();
  try {
    const directionId = await readDirectionId(supabase, slug);
    if (!directionId) return NextResponse.json(NOT_FOUND, { status: 404 });
    let query = supabase
      .from('voice_appeals')
      .select('id')
      .eq('id', appealId)
      .eq('direction_id', directionId);
    if (actor.viaDemo) query = query.eq('is_demo', true);
    const { data: appeal, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    if (!appeal) return NextResponse.json(NOT_FOUND, { status: 404 });
  } catch (error) {
    console.error('[voice] topic review check failed:', error.message);
    return NextResponse.json({ error: 'Не удалось выполнить действие' }, { status: 500 });
  }

  return respondToRule(
    'voice_confirm_topic',
    await supabase.rpc('voice_confirm_topic', {
      p_appeal_id: appealId,
      p_topic_id: topicId,
      p_actor_role: actor.role,
      p_via_demo: actor.viaDemo,
    }),
  );
}
