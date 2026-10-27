import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron entrypoint for idempotency_keys garbage collection.
 *
 * The table grows by every successful POST /api/reports retry-protected
 * call. Without cleanup it will eventually blow out storage. This deletes
 * everything past `expires_at` (24h TTL) plus a defensive hard-cap on
 * very old rows in case a row's expires_at column is null for any reason.
 *
 * Schedule: daily at 03:00 UTC (see vercel.json crons).
 *
 * Protected by CRON_SECRET when set.
 */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get('authorization') || '';
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  try {
    const supabase = createServerSupabaseClient();
    const nowIso = new Date().toISOString();
    const hardCutIso = new Date(Date.now() - 7 * 86400_000).toISOString();

    const { count: expiredCount, error: expiredErr } = await supabase
      .from('idempotency_keys')
      .delete({ count: 'exact' })
      .lt('expires_at', nowIso);

    if (
      expiredErr &&
      !/relation .* does not exist|idempotency_keys/i.test(expiredErr.message || '')
    ) {
      throw expiredErr;
    }

    // Defensive sweep: any row older than 7 days regardless of expires_at.
    const { count: hardCount, error: hardErr } = await supabase
      .from('idempotency_keys')
      .delete({ count: 'exact' })
      .lt('created_at', hardCutIso);

    if (hardErr && !/relation .* does not exist|idempotency_keys/i.test(hardErr.message || '')) {
      throw hardErr;
    }

    return NextResponse.json({
      ok: true,
      deleted_expired: expiredCount || 0,
      deleted_old: hardCount || 0,
    });
  } catch (error) {
    console.error('[cron/cleanup-idempotency] failed:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'cleanup failed' },
      { status: 500 },
    );
  }
}
