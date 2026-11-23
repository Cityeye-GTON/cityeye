import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import {
  decodeTicketCode,
  isTicketSecret,
  ticketJson,
  ticketNotFound,
} from '../../../../../lib/server/publicTickets.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A resident's ticket. Without `s` only the number, stage and time; with the
 * secret from the receipt, the full history. A wrong secret looks like no ticket.
 */
export async function GET(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-ticket',
    max: 60,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const code = decodeTicketCode((await params).code);
  const secret = request.nextUrl.searchParams.get('s');
  if (!code || (secret !== null && !isTicketSecret(secret))) return ticketNotFound();

  const { data, error } = await createServiceSupabaseClient().rpc('ticket_status', {
    p_code: code,
    p_secret: secret,
  });
  if (error) {
    console.error('[tickets] ticket_status failed:', error.message);
    return ticketJson({ error: 'Не удалось загрузить обращение' }, 500);
  }
  return data ? ticketJson(data) : ticketNotFound();
}
