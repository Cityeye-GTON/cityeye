import { NextResponse } from 'next/server';
import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { enforceRateLimit, rateLimitResponse } from './rateLimit.js';
import { getBearerToken, requireAuthenticatedRequest } from './requestAuth.js';
import { createServerSupabaseClient } from './supabaseServer.js';

const STATUS_BY_POSTGRES_CODE = {
  42501: 403, // not allowed for this role
  P0001: 400, // rejected by a rule
  P0002: 404, // not found
};

const ROLE_BY_PROFILE = { government: 'inspector', business: 'carrier' };

/** Turn a database rule function's result into an API response. */
export function respondToRule(fn, { data, error }) {
  if (!error) return NextResponse.json(data);

  const status = STATUS_BY_POSTGRES_CODE[error.code];
  if (!status) console.error(`[waste] ${fn} failed:`, error.message);
  return NextResponse.json(
    { error: status ? error.message : 'Не удалось выполнить действие' },
    { status: status ?? 500 },
  );
}

/**
 * Who is calling, for rules the server calls on their behalf. An account gets
 * its role from its verified profile. Without an account a demo role is only a
 * claim: the database checks it against demo data (`viaDemo`).
 */
export async function resolveWasteActor(request) {
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      const { profile } = await requireAuthenticatedRequest(request);
      const active = (profile.status ?? 'active') === 'active';
      return { role: (active && ROLE_BY_PROFILE[profile.role]) || 'resident', viaDemo: false };
    } catch {
      return { role: 'resident', viaDemo: false };
    }
  }

  const demoRole = DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;
  return demoRole ? { role: demoRole, viaDemo: true } : { role: 'resident', viaDemo: false };
}

/**
 * Call a database rule function as the caller. The function decides what the
 * caller may do: accounts by their profile, demo roles only on demo data.
 */
export async function callWasteRule(request, { bucket, max, fn, args }) {
  const limit = await enforceRateLimit(request, { bucket, max, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const authToken = getBearerToken(request.headers.get('authorization'));
  const demoRole = DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;

  const supabase = createServerSupabaseClient({ authToken });
  return respondToRule(fn, await supabase.rpc(fn, { ...args, p_demo_role: demoRole }));
}
