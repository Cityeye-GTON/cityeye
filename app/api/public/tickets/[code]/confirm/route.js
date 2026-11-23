import { enforceRateLimit, rateLimitResponse } from '../../../../../../lib/server/rateLimit.js';
import {
  decodeTicketCode,
  isTicketSecret,
  ticketJson,
  ticketNotFound,
} from '../../../../../../lib/server/publicTickets.js';
import { createServiceSupabaseClient } from '../../../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The resident answers «Решено?»: `{ s, solved }`. «Нет» reopens the work. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-ticket-confirm',
    max: 10,
    windowSec: 600,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const code = decodeTicketCode((await params).code);
  const body = await request.json().catch(() => ({}));
  if (!code || !isTicketSecret(body?.s)) return ticketNotFound();
  if (typeof body?.solved !== 'boolean') {
    return ticketJson({ error: 'Ответьте «да» или «нет»' }, 400);
  }

  const { data, error } = await createServiceSupabaseClient().rpc('ticket_confirm', {
    p_code: code,
    p_secret: body.s,
    p_solved: body.solved,
  });
  if (error) {
    if (error.code === 'P0002') return ticketNotFound();
    if (error.code === 'P0001') return ticketJson({ error: error.message }, 409);
    console.error('[tickets] ticket_confirm failed:', error.message);
    return ticketJson({ error: 'Не удалось сохранить ответ' }, 500);
  }
  return ticketJson(data);
}
