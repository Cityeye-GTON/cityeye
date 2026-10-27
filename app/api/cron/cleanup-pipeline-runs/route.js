import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron entrypoint for ai_pipeline_runs retention.
 *
 * The table grows ~1 row per /api/analyze call. /api/admin/metrics caps
 * its read at 10k rows and looks back 7 days, so anything older is dead
 * weight. This deletes rows older than the retention window (default 30d
 * — useful for quarterly cost / fallback rate trends, but no longer than
 * needed).
 *
 * Schedule: daily at 03:30 UTC (offset from idempotency cleanup).
 *
 * Override window with PIPELINE_RUNS_RETENTION_DAYS env (e.g. 14).
 */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get('authorization') || '';
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const retentionDays = Math.max(7, Number(process.env.PIPELINE_RUNS_RETENTION_DAYS) || 30);
  const cutoffIso = new Date(Date.now() - retentionDays * 86400_000).toISOString();

  try {
    const supabase = createServerSupabaseClient();
    const { count, error } = await supabase
      .from('ai_pipeline_runs')
      .delete({ count: 'exact' })
      .lt('created_at', cutoffIso);

    if (error && !/relation .* does not exist|ai_pipeline_runs/i.test(error.message || '')) {
      throw error;
    }

    return NextResponse.json({
      ok: true,
      retention_days: retentionDays,
      cutoff: cutoffIso,
      deleted: count || 0,
    });
  } catch (error) {
    console.error('[cron/cleanup-pipeline-runs] failed:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'cleanup failed' },
      { status: 500 },
    );
  }
}
