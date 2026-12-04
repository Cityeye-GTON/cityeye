import { NextResponse } from 'next/server';
import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { enforceRateLimit, rateLimitResponse } from './rateLimit.js';
import { resolveDirectionActor } from './directionActor.js';
import { getBearerToken, requireAuthenticatedRequest } from './requestAuth.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

const STATUS_BY_POSTGRES_CODE = {
  42501: 403, // not allowed for this role
  P0001: 400, // rejected by a rule
  P0002: 404, // not found
};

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

/** Who is calling, for rules the server calls on their behalf. */
export function resolveWasteActor(request, where) {
  return resolveDirectionActor(request, where);
}

/**
 * Call a database rule function for the caller. The function decides what they
 * may do: accounts by their role in the direction, demo roles only on demo data.
 * It is open to the server only and trusts `p_user_id`, so the id comes from a
 * checked session and never from the request's own data.
 * @param {{ fn: 'waste_submit_status_as' | 'waste_review_task_as' | 'waste_import_sites_as' }} options
 */
export async function callWasteRule(request, { bucket, max, fn, args }) {
  const limit = await enforceRateLimit(request, { bucket, max, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  let userId = null;
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      userId = (await requireAuthenticatedRequest(request)).profile.id;
    } catch (error) {
      // Never carry on as an anonymous resident: that would be another role.
      return NextResponse.json(
        { error: 'Войдите в аккаунт ещё раз' },
        { status: error.statusCode || 401 },
      );
    }
  }
  const demoRole =
    !userId && DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;

  const supabase = createServiceSupabaseClient();
  return respondToRule(
    fn,
    await supabase.rpc(fn, { ...args, p_user_id: userId, p_demo_role: demoRole }),
  );
}
