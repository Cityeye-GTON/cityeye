import { createServerSupabaseClient } from './supabaseServer.js';
import { DEMO_AUTH_ENABLED } from './featureFlags.js';

function createHttpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Supabase JWTs sit at ~600-900 chars. Anything an order of magnitude larger
// is either malformed or hostile — reject without parsing.
const MAX_BEARER_LEN = 4096;

export function getBearerToken(headerValue) {
  if (typeof headerValue !== 'string') return null;
  if (headerValue.length > MAX_BEARER_LEN) return null;
  const match = headerValue.match(/^Bearer\s+(\S+)$/i);
  const token = match?.[1]?.trim();
  if (!token || token.length > MAX_BEARER_LEN) return null;
  return token;
}

async function fetchAuthUser(token) {
  const supabase = createServerSupabaseClient({ authToken: token });
  const { data, error } = await supabase.auth.getUser(token);
  if (error) {
    const failure = createHttpError(
      error.message || 'Supabase auth request failed',
      error.status || 401,
    );
    // The auth service was out of reach (no answer or a 5xx), not a bad token.
    // The status stays as before; only callers that look at this flag differ.
    if (error.name === 'AuthRetryableFetchError' || error.status === 0 || error.status >= 500) {
      failure.retryable = true;
    }
    throw failure;
  }
  return data.user ?? null;
}

async function fetchOwnProfile(token, userId) {
  const supabase = createServerSupabaseClient({ authToken: token });
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw createHttpError(error.message || 'Failed to load profile', 500);
  }

  return data ?? null;
}

// The only identities the demo header can claim. It is a fixed list, so the
// header can't be used to act as a real account.
const DEMO_PROFILES = {
  'user@cityeye.kz': { role: 'citizen', full_name: 'Житель (демо)' },
  'business@cityeye.kz': {
    role: 'business',
    full_name: 'ТОО Алматы Сервис',
    organization_name: 'ТОО Алматы Сервис',
  },
  'gov@cityeye.kz': { role: 'government', full_name: 'Акимат (демо)' },
};

function resolveDemoProfile(email) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const preset = Object.hasOwn(DEMO_PROFILES, normalized) ? DEMO_PROFILES[normalized] : null;
  if (!preset) return null;
  return { id: null, email: normalized, status: 'active', ...preset };
}

export function buildReportAuthorFields(profile) {
  const reporterRole = profile.role;
  const isBusiness = reporterRole === 'business';
  const baseName = profile.full_name || profile.name || profile.organization_name || 'Пользователь';
  const userName = isBusiness
    ? profile.organization_name || profile.name || profile.full_name || 'Подрядчик'
    : baseName;

  return {
    user_email: profile.email,
    user_name: userName,
    reporter_role: reporterRole,
    reporter_org_name: isBusiness ? profile.organization_name || userName : null,
  };
}

export async function requireAuthenticatedRequest(request) {
  const token = getBearerToken(request.headers.get('authorization'));
  if (token) {
    const authUser = await fetchAuthUser(token);
    if (!authUser?.id) {
      throw createHttpError('Failed to verify session', 401);
    }
    const profile = await fetchOwnProfile(token, authUser.id);

    if (!profile) {
      throw createHttpError('Profile not found for authenticated user', 403);
    }

    // Defence-in-depth: even though each caller is supposed to invoke
    // assertManagedRole / assertReportCreator, block `disabled` accounts
    // here so a forgotten assert can't grant access. Their JWT may still
    // be valid until expiry — Supabase auth.getUser() doesn't know about
    // our profile-level state.
    if (profile.status === 'disabled') {
      throw createHttpError('Account is disabled', 403);
    }

    return {
      token,
      user: authUser,
      profile,
      demo: false,
    };
  }

  const demoEmail = request.headers.get('x-cityeye-demo-user');

  // Demo identities work without an account and can only touch rows marked
  // is_demo (enforced by callers and by RLS). Off unless explicitly enabled.
  if (!DEMO_AUTH_ENABLED) {
    throw createHttpError('Authentication required', 401);
  }

  if (!demoEmail) {
    throw createHttpError('Authentication required', 401);
  }

  const profile = resolveDemoProfile(demoEmail);

  if (!profile) {
    throw createHttpError('Demo profile not found', 403);
  }

  return {
    token: null,
    user: null,
    profile,
    demo: true,
  };
}

export function assertManagedRole(auth) {
  if (!auth?.profile) {
    throw createHttpError('Authentication required', 401);
  }

  const status = auth.profile.status ?? 'active';
  if (status !== 'active') {
    throw createHttpError('Account is not active', 403);
  }

  if (!['government', 'business'].includes(auth.profile.role)) {
    throw createHttpError('Only business and government accounts can update reports', 403);
  }
}

export function assertReportCreator(auth) {
  if (!auth?.profile) {
    throw createHttpError('Authentication required', 401);
  }

  const status = auth.profile.status ?? 'active';
  if (status === 'disabled') {
    throw createHttpError('Account is disabled', 403);
  }
}
