import { DEMO_AUTH_ENABLED } from './featureFlags.js';
import { getBearerToken, requireAuthenticatedRequest } from './requestAuth.js';

/**
 * Who is calling. An account gets its role from its verified profile. Without
 * an account a demo role is only a claim: the database checks it against demo
 * data (`viaDemo`).
 *
 * @param {Request} request
 * @param {Record<string, string>} roleByProfile direction role for each profile role
 */
export async function resolveDirectionActor(request, roleByProfile) {
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      const { profile } = await requireAuthenticatedRequest(request);
      const active = (profile.status ?? 'active') === 'active';
      return { role: (active && roleByProfile[profile.role]) || 'resident', viaDemo: false };
    } catch {
      return { role: 'resident', viaDemo: false };
    }
  }

  const demoRole = DEMO_AUTH_ENABLED ? request.headers.get('x-cityeye-direction-role') : null;
  return demoRole ? { role: demoRole, viaDemo: true } : { role: 'resident', viaDemo: false };
}
