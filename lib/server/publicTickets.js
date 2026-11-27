import { NextResponse } from 'next/server.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CODE_LENGTH = 24;

/** Tickets carry a secret in the answer: nothing here may be cached. */
export const NO_STORE = { 'Cache-Control': 'no-store' };

export function ticketJson(body, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function ticketNotFound() {
  return ticketJson({ error: 'Обращение не найдено' }, 404);
}

/** The code from the URL: percent-encoded Cyrillic or a Latin alias. Null if it cannot be one. */
export function decodeTicketCode(raw) {
  try {
    const code = decodeURIComponent(String(raw ?? '')).trim();
    return code && code.length <= MAX_CODE_LENGTH ? code : null;
  } catch {
    return null;
  }
}

export function isTicketSecret(value) {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * Give a new appeal or report its public number. The resident's submission has
 * already succeeded, so a failure here is logged and never raised.
 * @returns {Promise<{code: string, secret: string} | null>}
 */
export async function issueTicket(territory, kind, refId) {
  try {
    const { data, error } = await createServiceSupabaseClient().rpc('ticket_issue', {
      p_territory: territory,
      p_kind: kind,
      p_ref_id: refId,
    });
    if (error || !data?.code || !data?.secret) {
      console.error('[tickets] ticket_issue failed:', error?.message ?? 'empty answer');
      return null;
    }
    return { code: data.code, secret: data.secret };
  } catch (error) {
    console.error('[tickets] ticket_issue failed:', error.message);
    return null;
  }
}
