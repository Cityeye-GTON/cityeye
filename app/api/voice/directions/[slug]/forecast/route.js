import { NextResponse } from 'next/server';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor, VOICE_READ_ROLES } from '../../../../../../lib/server/voiceActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Gathering appeals and growing topics. Counts only. Apart from the overview, which everyone loads. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!VOICE_READ_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Только для сотрудников' }, { status: 403 });
  }
  const supabase = createServiceSupabaseClient();

  try {
    const { data: direction, error } = await supabase
      .from('directions')
      .select('id')
      .eq('slug', slug)
      .eq('module', 'district_voice')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!direction) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });

    const [near, trends] = await Promise.all([
      supabase.rpc('voice_near_systemic', { p_direction_id: direction.id }),
      supabase.rpc('voice_topic_trends', { p_direction_id: direction.id }),
    ]);
    const failed = near.error ?? trends.error;
    if (failed) throw new Error(failed.message);

    return NextResponse.json({ nearSystemic: near.data, trends: trends.data });
  } catch (error) {
    console.error('[voice forecast] failed:', error.message);
    return NextResponse.json({ error: 'Не удалось построить прогноз' }, { status: 500 });
  }
}
