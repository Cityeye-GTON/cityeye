import { NextResponse } from 'next/server';

/**
 * Guard for /api/cron/*. Returns a response to send when the caller isn't
 * allowed, otherwise null. Fails closed: in production a missing CRON_SECRET
 * rejects every caller rather than leaving the endpoint open.
 */
export function rejectUnauthorizedCron(request) {
  const secret = process.env.CRON_SECRET;

  if (!secret) {
    if (process.env.NODE_ENV !== 'production') return null;
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 });
  }

  const auth = request.headers.get('authorization') || '';
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}
