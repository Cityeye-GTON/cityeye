import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { scrubPersonalData } from '../../../../../../lib/voice/privacy.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The same rule as the database: only photos from this project's storage.
const PHOTO_URL =
  /^https:\/\/dvwfjpqbnusjegwtpyau\.supabase\.co\/storage\/v1\/object\/public\/reports-images\/[A-Za-z0-9._-]+$/;

export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-resolve',
    max: 30,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: problem } = await supabase
    .from('voice_problems')
    .select('direction_id')
    .eq('id', id)
    .maybeSingle();

  const actor = await resolveVoiceActor(request, { directionId: problem?.direction_id });
  if (!['service', 'akimat'].includes(actor.role)) {
    return NextResponse.json(
      { error: 'Закрыть проблему может служба или акимат' },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const afterPhotoUrl =
    typeof body?.after_photo_url === 'string' && body.after_photo_url.trim()
      ? body.after_photo_url.trim()
      : null;
  if (afterPhotoUrl && !PHOTO_URL.test(afterPhotoUrl)) {
    return NextResponse.json({ error: 'Фото не принято. Загрузите его ещё раз.' }, { status: 400 });
  }

  // The note is shown publicly, so it goes through the same scrubbing.
  const result = await supabase.rpc('voice_resolve_problem', {
    p_problem_id: id,
    p_note: typeof body?.note === 'string' ? scrubPersonalData(body.note) : null,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
    // Optional photo «после»; the database accepts only this project's storage.
    p_after_photo_url: afterPhotoUrl,
  });
  return respondToRule('voice_resolve_problem', result);
}
