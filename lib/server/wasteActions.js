import { NextResponse } from 'next/server';
import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { enforceRateLimit, rateLimitResponse } from './rateLimit.js';
import { getBearerToken } from './requestAuth.js';
import { createServerSupabaseClient } from './supabaseServer.js';

const STATUS_BY_POSTGRES_CODE = {
  42501: 403, // not allowed for this role
  P0001: 400, // rejected by a rule
  P0002: 404, // not found
};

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
  const { data, error } = await supabase.rpc(fn, { ...args, p_demo_role: demoRole });

  if (error) {
    const status = STATUS_BY_POSTGRES_CODE[error.code];
    if (!status) console.error(`[waste] ${fn} failed:`, error.message);
    return NextResponse.json(
      { error: status ? error.message : 'Не удалось выполнить действие' },
      { status: status ?? 500 },
    );
  }

  return NextResponse.json(data);
}
