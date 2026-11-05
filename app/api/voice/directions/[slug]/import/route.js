import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import {
  resolveVoiceActor,
  submitVoiceAppeal,
  VOICE_STAFF_ROLES,
} from '../../../../../../lib/server/voiceActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ROWS = 500;

export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'voice-import', max: 10, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveVoiceActor(request, { slug });
  if (!VOICE_STAFF_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Импорт доступен только сотрудникам' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const rows = Array.isArray(body?.appeals) ? body.appeals : [];
  if (rows.length === 0 || rows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `В файле должно быть от 1 до ${MAX_ROWS} строк` },
      { status: 400 },
    );
  }

  // Oldest first, so the systemic rule sees appeals in the order they happened.
  const ordered = [...rows].sort((a, b) =>
    String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')),
  );

  let inserted = 0;
  let problems = 0;
  const failed = [];
  for (const appeal of ordered) {
    const { data, error } = await submitVoiceAppeal({ slug, appeal, source: 'csv', actor });
    if (error) {
      failed.push(error.message);
      continue;
    }
    inserted += 1;
    if (data?.problem_created) problems += 1;
  }

  return NextResponse.json({
    inserted,
    problems,
    failed: failed.length,
    firstError: failed[0] ?? null,
  });
}
