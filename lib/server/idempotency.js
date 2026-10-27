/**
 * Idempotency store for POST routes.
 *
 * Client supplies an `Idempotency-Key` header (UUID generated per logical
 * submission). On first success we cache (key, response) for 24h; on retry
 * we return the cached response without re-running the handler. This kills
 * the duplicate-report problem caused by offline-queue retries on flaky
 * networks.
 *
 * Fail-soft: if the table is missing or Supabase is down we skip the cache
 * and fall through to the handler — duplicates are recoverable, denying
 * service is not.
 */

const KEY_HEADER = 'idempotency-key';
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function getIdempotencyKey(request) {
  const raw = request.headers?.get?.(KEY_HEADER);
  if (!raw) return null;
  const key = raw.trim();
  if (!KEY_PATTERN.test(key)) return null;
  return key;
}

function isMissingTable(err) {
  return err && /relation .* does not exist|idempotency_keys/i.test(err.message || '');
}

export async function lookupIdempotent({ supabase, key, route, userId = null }) {
  if (!supabase || !key) return null;
  try {
    const { data, error } = await supabase
      .from('idempotency_keys')
      .select('status_code, response, user_id, route, expires_at')
      .eq('key', key)
      .maybeSingle();
    if (error) {
      if (!isMissingTable(error)) console.warn('[idempotency] lookup failed:', error.message);
      return null;
    }
    if (!data) return null;
    if (data.route && data.route !== route) return null;
    // Tighten user-scoping: if the cached entry was created by an
    // authenticated user, the lookup MUST present a matching userId.
    // Previous form `userId && data.user_id && ...` let an anonymous
    // request retrieve a logged-in user's cached response by guessing
    // the key — a cross-tenant response leak.
    if (data.user_id) {
      if (!userId || data.user_id !== userId) return null;
    }
    if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) return null;
    return { statusCode: data.status_code, response: data.response };
  } catch {
    return null;
  }
}

// 24h TTL applied client-side as a defence-in-depth — the table may have a
// default but we shouldn't rely on it. The cleanup-idempotency cron
// removes anything past expires_at.
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export async function storeIdempotent({
  supabase,
  key,
  route,
  userId = null,
  statusCode,
  response,
}) {
  if (!supabase || !key) return;
  const expiresAt = new Date(Date.now() + DEFAULT_TTL_MS).toISOString();
  try {
    let { error } = await supabase.from('idempotency_keys').upsert(
      {
        key,
        user_id: userId,
        route,
        status_code: statusCode,
        response,
        expires_at: expiresAt,
      },
      { onConflict: 'key' },
    );

    // If a deployment is ahead of the migration and `expires_at` doesn't
    // exist yet, retry without it — duplicates remain prevented for the
    // session, just not auto-expired.
    if (error && /column .*expires_at.* does not exist/i.test(error.message || '')) {
      ({ error } = await supabase.from('idempotency_keys').upsert(
        {
          key,
          user_id: userId,
          route,
          status_code: statusCode,
          response,
        },
        { onConflict: 'key' },
      ));
    }

    if (error && !isMissingTable(error)) {
      console.warn('[idempotency] store failed:', error.message);
    }
  } catch {
    // best-effort
  }
}
