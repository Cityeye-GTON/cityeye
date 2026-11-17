import { NextResponse } from 'next/server';
import {
  enforceRateLimit,
  enforceSharedRateLimit,
  rateLimitResponse,
} from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { submitVoiceAppeal } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RESIDENT = { role: 'resident', viaDemo: false };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 20;

/**
 * A resident sends an appeal from the site. No account: the same rule as for
 * the bot and the operator decides where it goes.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-resident',
    max: 5,
    windowSec: 600,
  });
  if (!limit.allowed) return rateLimitResponse(limit);
  // The same limit across every copy of the site.
  const shared = await enforceSharedRateLimit(request, {
    bucket: 'voice-resident',
    max: 5,
    windowSec: 600,
  });
  if (!shared.allowed) return rateLimitResponse(shared);

  const { slug } = await params;
  const body = await request.json().catch(() => ({}));

  // A field people never see. Bots fill every field; answer them as if it worked.
  if (body?.website) return NextResponse.json({ appeal_id: null });

  const appeal = body?.appeal ?? {};
  return respondToRule(
    'voice_submit_appeal',
    await submitVoiceAppeal({
      slug,
      appeal: {
        topic_id: typeof appeal.topic_id === 'string' ? appeal.topic_id : null,
        lat: appeal.lat,
        lng: appeal.lng,
        address: appeal.address,
        body: appeal.body,
      },
      source: 'web',
      actor: RESIDENT,
    }),
  );
}

/**
 * What happened to the resident's own appeals. The browser keeps their ids;
 * an id is the only key, and the answer holds no text or address.
 */
export async function GET(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-resident-status',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const ids = (request.nextUrl.searchParams.get('ids') ?? '')
    .split(',')
    .filter((id) => UUID.test(id))
    .slice(0, MAX_IDS);
  if (ids.length === 0) return NextResponse.json({ items: [] });

  const supabase = createServiceSupabaseClient();
  const { data: direction, error: directionError } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .eq('module', 'district_voice')
    .maybeSingle();
  if (directionError || !direction) {
    return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('voice_appeals')
    .select(
      'id,topic_id,district_id,created_at,problem:voice_problems(id,status,appeal_count,due_at,in_progress_at,resolved_at,resolution_note)',
    )
    .eq('direction_id', direction.id)
    .in('id', ids);
  if (error) {
    console.error('[voice] resident status failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить обращения' }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}
