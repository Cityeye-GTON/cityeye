import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import { resolveVoiceActor } from '../../../../../../lib/server/voiceActions.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import { scrubPersonalData } from '../../../../../../lib/voice/privacy.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INSTRUCTING_ROLES = ['leader', 'akimat'];

/** The leadership's instruction on a problem, with an optional new deadline. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'voice-instruct',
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
  if (!INSTRUCTING_ROLES.includes(actor.role)) {
    return NextResponse.json(
      { error: 'Давать поручения может руководство или акимат' },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const dueAt = typeof body?.due_at === 'string' && body.due_at ? new Date(body.due_at) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) {
    return NextResponse.json({ error: 'Неверная дата' }, { status: 400 });
  }

  // The note is shown publicly in the problem's progress, so it is scrubbed.
  const result = await supabase.rpc('voice_leader_instruction', {
    p_problem_id: id,
    p_note: typeof body?.note === 'string' ? scrubPersonalData(body.note) : null,
    p_due_at: dueAt ? dueAt.toISOString() : null,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
  });
  return respondToRule('voice_leader_instruction', result);
}
