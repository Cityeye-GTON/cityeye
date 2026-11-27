import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { getBearerToken, requireAuthenticatedRequest } from './requestAuth.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

async function readMemberRole(userId, { slug, directionId }, client) {
  if (!slug && !directionId) return null;

  const query = (client ?? createServiceSupabaseClient())
    .from('direction_members')
    .select('role,directions!inner(slug)')
    .eq('user_id', userId);
  const { data, error } = await (
    slug ? query.eq('directions.slug', slug) : query.eq('direction_id', directionId)
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.role ?? null;
}

// A real "no" (bad token, ended session, no profile, disabled account) carries a
// 4xx status. A database stall, the auth service out of reach or a rate limit
// (429) is a failed lookup: the caller may try again.
const isLookupFailure = (error) => {
  if (error?.retryable === true) return true;
  const status = error?.statusCode;
  return !(Number.isInteger(status) && status >= 400 && status < 500 && status !== 429);
};

/**
 * Who is calling, in this direction. An account has the role it was given in
 * the direction, or none. Without an account a demo role is only a claim: the
 * database checks it against demo data (`viaDemo`).
 *
 * When the lookup itself failed the answer also has `lookupFailed: true`, so a
 * route may say "try again" instead of "no access". Without it nothing changes:
 * still no user and no role.
 *
 * @param {Request} request
 * @param {{ slug?: string, directionId?: string }} where the direction
 * @param {{ authenticate?: Function, client?: object }} [deps] for tests
 */
export async function resolveDirectionActor(request, where, deps = {}) {
  const { authenticate = requireAuthenticatedRequest, client } = deps;
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      const { profile } = await authenticate(request);
      const active = (profile.status ?? 'active') === 'active';
      const role = active ? await readMemberRole(profile.id, where, client) : null;
      return { role: role ?? 'resident', viaDemo: false, userId: profile.id };
    } catch (error) {
      console.warn('[auth] direction role unavailable:', error.message);
      const actor = { role: 'resident', viaDemo: false, userId: null };
      return isLookupFailure(error) ? { ...actor, lookupFailed: true } : actor;
    }
  }

  const demoRole = DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;
  return demoRole
    ? { role: demoRole, viaDemo: true, userId: null }
    : { role: 'resident', viaDemo: false, userId: null };
}
