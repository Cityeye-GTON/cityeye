import { NextResponse } from 'next/server';
import { rejectUnauthorizedCron } from '../../../../lib/server/cronAuth.js';
import { createServiceSupabaseClient } from '../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Retention for ai_predictions_calibration.
 *
 * Labelled rows (was_correct IS NOT NULL) are training data — keep forever.
 * Unlabelled rows past CALIBRATION_RETENTION_DAYS will never be labelled
 * (the verifier window has passed), so they're noise.
 *
 * Schedule: daily at 04:00 UTC.
 */
export async function GET(request) {
  const rejected = rejectUnauthorizedCron(request);
  if (rejected) return rejected;

  const retentionDays = Math.max(30, Number(process.env.CALIBRATION_RETENTION_DAYS) || 90);
  const cutoffIso = new Date(Date.now() - retentionDays * 86400_000).toISOString();

  try {
    const supabase = createServiceSupabaseClient();
    const { count, error } = await supabase
      .from('ai_predictions_calibration')
      .delete({ count: 'exact' })
      .lt('created_at', cutoffIso)
      .is('was_correct', null);

    if (
      error &&
      !/relation .* does not exist|ai_predictions_calibration/i.test(error.message || '')
    ) {
      throw error;
    }

    return NextResponse.json({
      ok: true,
      retention_days: retentionDays,
      cutoff: cutoffIso,
      deleted_unlabeled: count || 0,
    });
  } catch (error) {
    console.error('[cron/cleanup-calibration] failed:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'cleanup failed' },
      { status: 500 },
    );
  }
}
