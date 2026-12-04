import { NextResponse } from 'next/server';
import { isOcrConfigured, verifyCompletion } from '../../../backend/src/alemServices.js';
import { validateVerifyPayload } from '../../../lib/server/apiValidation.js';
import { updateReport } from '../../../lib/server/reportRepository.js';
import { enforceRateLimit, rateLimitResponse } from '../../../lib/server/rateLimit.js';
import { assertManagedRole, requireAuthenticatedRequest } from '../../../lib/server/requestAuth.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Before/after photo comparison. This is only a hint: it stores the score for
 * the employee reviewing the case and never changes the status. Closing or
 * reopening a case is always a person's decision.
 */
export async function POST(request) {
  let auth;
  try {
    auth = await requireAuthenticatedRequest(request);
    assertManagedRole(auth);
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Authentication required' },
      { status: error.statusCode || 401 },
    );
  }

  const rl = await enforceRateLimit(request, { bucket: 'verify', max: 15, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  if (!isOcrConfigured()) {
    return NextResponse.json({ error: 'Photo comparison is not configured' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { before_url, after_url, type, description, report_id } = validateVerifyPayload(body);
    const result = await verifyCompletion(before_url, after_url, { type, description });

    if (report_id) {
      try {
        await updateReport(
          report_id,
          {},
          {
            profile: auth.profile,
            demoOnly: auth.demo,
            systemPatch: { verification_score: result.confidence },
          },
        );
      } catch (updateError) {
        console.warn('Verification score was not saved:', updateError.message);
      }
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('Verify failed:', error.message);
    return NextResponse.json(
      { error: 'Verification failed', detail: error.message },
      { status: error.statusCode || 500 },
    );
  }
}
