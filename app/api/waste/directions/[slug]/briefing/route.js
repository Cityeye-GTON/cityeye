import { NextResponse } from 'next/server';
import { resolveDirectionActor } from '../../../../../../lib/server/directionActor.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { readWasteSummaryRows } from '../../../../../../lib/server/wasteRepository.js';
import { alemText } from '../../../../../../lib/server/alemText.js';
import { buildWasteSummary, PERIOD_OPTIONS } from '../../../../../../lib/waste/summary.js';
import {
  acceptDraft,
  briefingFallback,
  buildBriefingFacts,
  buildBriefingMessages,
} from '../../../../../../lib/waste/briefing.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF_ROLES = ['inspector', 'akimat'];
const DEFAULT_DAYS = 7;

/**
 * A draft note for the housing department. The model only rewords the
 * summary's figures; a draft that adds a number is replaced by the plain one.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'waste-briefing',
    max: 10,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveDirectionActor(request, { slug });
  if (!STAFF_ROLES.includes(actor.role)) {
    return NextResponse.json({ error: 'Доступно только сотрудникам' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const days = PERIOD_OPTIONS.includes(Number(body?.days)) ? Number(body.days) : DEFAULT_DAYS;
  const lang = body?.lang === 'kk' ? 'kk' : 'ru';

  try {
    const rows = await readWasteSummaryRows(slug, days);
    if (!rows) return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
    const summary = buildWasteSummary({ ...rows, lang, days });
    const facts = buildBriefingFacts(summary, { days });

    // Kazakh wording from qwen3 is not reliable yet (it mistranslates terms),
    // so Kazakh notes use the plain text until a Kazakh model is available.
    const draft =
      lang === 'ru' ? acceptDraft(await alemText(buildBriefingMessages(facts, lang)), facts) : null;
    return NextResponse.json({
      days,
      text: draft ?? briefingFallback(facts, lang),
      source: draft ? 'model' : 'rules',
    });
  } catch (error) {
    console.error('[waste] briefing failed:', error.message);
    return NextResponse.json({ error: 'Не удалось подготовить справку' }, { status: 500 });
  }
}
