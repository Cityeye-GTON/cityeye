import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import { forgetPublicReports } from '../../../../../../lib/server/publicReports.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';
import {
  UUID,
  addressKey,
  pickClientIp,
  supportHash,
} from '../../../../../../lib/server/support.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

// The database's own error codes (see voice_support_toggle).
const FAILURES = {
  P0002: [404, 'Проблема не найдена'],
  P0011: [409, 'Проблема уже решена'],
  P0003: [429, 'С этого адреса уже поддержали — попробуйте позже'],
  22023: [400, 'Неверный запрос'],
};

/**
 * A resident supports a problem (on: true) or takes the support back (on:
 * false). `id` is the problem's own uuid (voice_problems.id), `supporter` the
 * random id the browser keeps. Only the count and the resident's own state
 * come back.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-support',
    max: 30,
    windowSec: 60,
    ipOnly: true,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const id = (await params).id;
  const body = await request.json().catch(() => null);
  const supporter = body?.supporter;
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof supporter !== 'string' ||
    !UUID.test(supporter) ||
    typeof body?.on !== 'boolean'
  ) {
    return reply({ error: 'Неверный запрос' }, 400);
  }

  try {
    const { data, error } = await createServiceSupabaseClient().rpc('voice_support_toggle', {
      p_problem_id: id.toLowerCase(),
      p_supporter_hash: await supportHash(`supporter:${supporter.toLowerCase()}`),
      p_ip_hash: await supportHash(`ip:${addressKey(pickClientIp(request))}`),
      p_on: body.on,
    });
    if (error) {
      const known = FAILURES[error.code];
      if (known) return reply({ error: known[1] }, known[0]);
      console.error('[support] toggle failed, code:', error.code);
      return reply({ error: 'Не удалось сохранить' }, 500);
    }
    // The new number should show on the map and in the feed at once, for the
    // problem's own territory; a repeat or an empty removal changes nothing.
    if (data?.changed !== false && typeof data?.direction_slug === 'string') {
      forgetPublicReports(data.direction_slug);
    }
    return reply({
      support_count: Number(data?.support_count) || 0,
      supported: data?.supported === true,
    });
  } catch (error) {
    console.error('[support] failed:', error?.name, error?.code);
    return reply({ error: 'Не удалось сохранить' }, 500);
  }
}
