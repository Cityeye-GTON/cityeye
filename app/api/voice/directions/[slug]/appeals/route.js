import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { respondToRule } from '../../../../../../lib/server/wasteActions.js';
import {
  resolveVoiceActor,
  submitVoiceAppeal,
  VOICE_READ_ROLES,
  VOICE_STAFF_ROLES,
} from '../../../../../../lib/server/voiceActions.js';
import { readVoiceAppeals } from '../../../../../../lib/server/voiceRepository.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FORBIDDEN = { error: 'Обращения доступны только сотрудникам' };

/** Staff only: this is the one place appeal text and addresses are shown. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!VOICE_READ_ROLES.includes(actor.role)) {
    return NextResponse.json(FORBIDDEN, { status: 403 });
  }

  try {
    const items = await readVoiceAppeals(slug, { demoOnly: actor.viaDemo });
    if (!items) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    return NextResponse.json({ items });
  } catch (error) {
    console.error('[voice] appeals failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить обращения' }, { status: 500 });
  }
}

export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'voice-appeal', max: 60, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!VOICE_STAFF_ROLES.includes(actor.role)) {
    return NextResponse.json(FORBIDDEN, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const source = body?.source === 'voice' ? 'voice' : 'manual';
  const { created_at: _ignored, ...appeal } = body?.appeal ?? {};

  return respondToRule(
    'voice_submit_appeal',
    await submitVoiceAppeal({ slug, appeal, source, actor }),
  );
}
