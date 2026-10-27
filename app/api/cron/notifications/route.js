import { NextResponse } from 'next/server';
import { deliverPendingNotifications } from '../../../../lib/server/notifications.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron entrypoint for notification delivery.
 *
 * Protected by a shared secret. Vercel Cron sends an `Authorization: Bearer
 * <CRON_SECRET>` header when `CRON_SECRET` is set in env. We reject other
 * callers so this can't be used as a free work-trigger.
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
    const result = await deliverPendingNotifications({ limit: 50 });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('[cron/notifications] failed:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'delivery failed' },
      { status: 500 },
    );
  }
}
