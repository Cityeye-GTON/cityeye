import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { getBearerToken, requireAuthenticatedRequest } from './requestAuth.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

async function readMemberRole(userId, { slug, directionId }) {
  if (!slug && !directionId) return null;

  const query = createServiceSupabaseClient()
    .from('direction_members')
    .select('role,directions!inner(slug)')
    .eq('user_id', userId);
  const { data, error } = await (
    slug ? query.eq('directions.slug', slug) : query.eq('direction_id', directionId)
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.role ?? null;
}

/**
 * Who is calling, in this direction. An account has the role it was given in
 * the direction, or none. Without an account a demo role is only a claim: the
 * database checks it against demo data (`viaDemo`).
 *
 * @param {Request} request
 * @param {{ slug?: string, directionId?: string }} where the direction
 */
export async function resolveDirectionActor(request, where) {
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      const { profile } = await requireAuthenticatedRequest(request);
      const active = (profile.status ?? 'active') === 'active';
      const role = active ? await readMemberRole(profile.id, where) : null;
      return { role: role ?? 'resident', viaDemo: false, userId: profile.id };
    } catch (error) {
      console.warn('[auth] direction role unavailable:', error.message);
      return { role: 'resident', viaDemo: false, userId: null };
    }
  }

  const demoRole = DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;
  return demoRole
    ? { role: demoRole, viaDemo: true, userId: null }
    : { role: 'resident', viaDemo: false, userId: null };
}
