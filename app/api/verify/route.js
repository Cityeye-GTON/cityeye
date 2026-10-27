import { NextResponse } from 'next/server';
import { isOcrConfigured, verifyCompletion } from '../../../backend/src/alemServices.js';
import { validateVerifyPayload } from '../../../lib/server/apiValidation.js';
import { updateReport } from '../../../lib/server/reportRepository.js';
import { enforceRateLimit, rateLimitResponse } from '../../../lib/server/rateLimit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const rl = await enforceRateLimit(request, { bucket: 'verify', max: 15, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  if (!isOcrConfigured()) {
    return NextResponse.json({ error: 'OCR/Vision model not configured' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { before_url, after_url, type, description } = validateVerifyPayload(body);
    const result = await verifyCompletion(before_url, after_url, { type, description });

    // Auto-reopen: if AI Verify says NOT_FIXED and report_id is provided,
    // automatically set status back to in_progress with AI reasoning
    const reportId = body.report_id;
    if (reportId && result.verdict === 'NOT_FIXED') {
      try {
        await updateReport(reportId, {
          status: 'in_progress',
          verification_score: result.confidence,
          proof_status: 'rejected',
          partner_comment: `[AI Verify] Проблема не устранена: ${result.reasoning}. Кейс автоматически переоткрыт.`,
        });
        result.auto_reopened = true;
      } catch (reopenErr) {
        console.warn('Auto-reopen failed:', reopenErr.message);
        result.auto_reopened = false;
        result.auto_reopen_error = reopenErr.message;
      }
    }

    // Store verification score for VERIFIED/SUSPICIOUS too
    if (reportId && result.verdict !== 'NOT_FIXED') {
      try {
        const updates = {
          verification_score: result.confidence,
          proof_status: result.verdict === 'VERIFIED' ? 'accepted' : 'pending_review',
        };
        if (result.verdict === 'VERIFIED') {
          updates.status = 'verified';
        }
        await updateReport(reportId, updates);
      } catch (updateErr) {
        console.warn('Verify status update failed:', updateErr.message);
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
