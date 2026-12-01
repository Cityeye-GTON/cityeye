import { NextResponse } from 'next/server';
import { withSignedPhotos } from '../../../../../../lib/server/photos.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor, VOICE_READ_ROLES } from '../../../../../../lib/server/voiceActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const APPEALS_LIMIT = 100;

/** The appeals behind a problem. They hold addresses and free text, so staff only. */
export async function GET(request, { params }) {
  const { id } = await params;
  const supabase = createServiceSupabaseClient();
  const { data: problem } = await supabase
    .from('voice_problems')
    .select('direction_id')
    .eq('id', id)
    .maybeSingle();

  const actor = await resolveVoiceActor(request, { directionId: problem?.direction_id });
  if (!VOICE_READ_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Обращения доступны только сотрудникам' }, { status: 403 });
  }

  let query = supabase
    .from('voice_appeals')
    .select('id,address,body,source,created_at,photo_url')
    .eq('problem_id', id)
    .order('created_at', { ascending: false })
    .limit(APPEALS_LIMIT);
  if (actor.viaDemo) query = query.eq('is_demo', true);

  const { data, error } = await query;
  if (error) {
    console.error('[problem appeals] failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
  return NextResponse.json({ items: await withSignedPhotos(supabase, data) });
}
