import { comparePhotoComposite } from '../../../../../../backend/src/alemServices.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { callWasteRule } from '../../../../../../lib/server/wasteActions.js';
import { interpretPhotoCheck } from '../../../../../../lib/waste/rules.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_COMPOSITE_CHARS = 2_000_000;

/** A failed or missing check is never an error: the task just goes to a person. */
async function runPhotoCheck(composite) {
  const valid =
    typeof composite === 'string' &&
    composite.startsWith('data:image/jpeg;base64,') &&
    composite.length <= MAX_COMPOSITE_CHARS;
  if (!valid) return { check: 'unavailable', note: null };

  try {
    const answer = await comparePhotoComposite(composite);
    return { check: interpretPhotoCheck(answer), note: answer?.reasoning ?? null };
  } catch (error) {
    console.warn('[waste] photo check failed:', error.message);
    return { check: 'unavailable', note: null };
  }
}

export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'waste-photo-check',
    max: 10,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const { check, note } = await runPhotoCheck(body?.composite);

  return callWasteRule(request, {
    bucket: 'waste-close',
    max: 10,
    fn: 'waste_close_task',
    args: {
      p_task_id: id,
      p_after_photo_url: body?.after_photo_url ?? null,
      p_photo_check: check,
      p_photo_check_note: typeof note === 'string' ? note : null,
    },
  });
}
