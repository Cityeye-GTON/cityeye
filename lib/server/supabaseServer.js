import { createClient } from '@supabase/supabase-js';

/**
 * Resolve Supabase credentials strictly from environment variables.
 *
 * Previous versions of this file shipped real production credentials as
 * fallback defaults so that `npm run dev` would "just work" on a fresh
 * clone. Two problems with that:
 *   1. The anon key for prod was visible in git history.
 *   2. A misconfigured deployment (env vars not set) silently pointed at
 *      the prod database — extremely dangerous on staging/preview.
 *
 * Now: missing env vars throw at module load. Local dev must copy
 * .env.example to .env.local and fill in their own project's values.
 */

function isPlaceholder(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    trimmed.toLowerCase().startsWith('your_') || trimmed === 'https://your-project.supabase.co'
  );
}

function resolveEnvValue(...values) {
  for (const value of values) {
    if (isPlaceholder(value)) continue;
    return String(value).trim();
  }
  return null;
}

const rawUrl = resolveEnvValue(process.env.SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL);

const rawAnonKey = resolveEnvValue(
  process.env.SUPABASE_ANON_KEY,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

if (!rawUrl || !rawAnonKey) {
  // Throw with a precise message so deploys fail loudly. We *don't* throw
  // at the very top of cron/build steps that may legitimately not need
  // Supabase — only when createServerSupabaseClient() is actually called.
  // To keep that lazy behaviour, we capture the error and re-throw on
  // first use rather than at import time.
}

export const SUPABASE_URL = rawUrl ? rawUrl.replace(/\/$/, '') : null;
export const SUPABASE_ANON_KEY = rawAnonKey;

/**
 * Bypasses row level security. Server only, for work that has no signed-in
 * user: the Telegram bot and its message queue.
 */
export function createServiceSupabaseClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_URL || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  return createClient(SUPABASE_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function createServerSupabaseClient({ authToken = null } = {}) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      'Supabase env vars are not set. Provide SUPABASE_URL/SUPABASE_ANON_KEY ' +
        '(or NEXT_PUBLIC_* equivalents). See .env.example.',
    );
  }

  const globalHeaders = authToken ? { Authorization: `Bearer ${authToken}` } : {};

  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: globalHeaders,
    },
  });
}
