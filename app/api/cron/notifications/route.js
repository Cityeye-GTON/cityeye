import { NextResponse } from 'next/server';
import { rejectUnauthorizedCron } from '../../../../lib/server/cronAuth.js';
import { deliverPendingNotifications } from '../../../../lib/server/notifications.js';
import { deliverTelegramOutbox } from '../../../../lib/server/telegramOutbox.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Cron entrypoint for notification delivery.
 *
 * Protected by a shared secret sent as `Authorization: Bearer <CRON_SECRET>`,
 * so this can't be used as a free work-trigger.
 */
export async function GET(request) {
  const rejected = rejectUnauthorizedCron(request);
  if (rejected) return rejected;

  try {
    const [result, telegram] = await Promise.all([
      deliverPendingNotifications({ limit: 50 }),
      deliverTelegramOutbox(),
    ]);
    return NextResponse.json({ ok: true, ...result, telegram });
  } catch (error) {
    console.error('[cron/notifications] failed:', error);
    return NextResponse.json(
      { ok: false, error: error.message || 'delivery failed' },
      { status: 500 },
    );
  }
}
