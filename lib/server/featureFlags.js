/**
 * Server-side feature flags.
 *
 * Read from environment variables once at module load; any change requires
 * redeploy. Keeping this in a single place makes it easy to audit what is
 * enabled in each environment (prod/staging/dev).
 */

function readBooleanFlag(name, { defaultValue = false } = {}) {
  const raw = process.env[name];
  if (raw == null) return defaultValue;
  const normalized = String(raw).trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

/**
 * Whether the demo-auth header path (`x-cityeye-demo-user`) is honoured.
 *
 * MUST default to `false`. In production this flag must stay unset, otherwise
 * anyone could impersonate government or contractor accounts by setting a
 * single header. Enable locally / in staging only.
 */
export const DEMO_AUTH_ENABLED = readBooleanFlag('ENABLE_DEMO_AUTH', { defaultValue: false });

/**
 * Whether the AI content moderation pre-filter runs before triage.
 * Defaults to `true` — disabling it is an explicit opt-out for debugging.
 */
export const MODERATION_ENABLED = readBooleanFlag('ENABLE_MODERATION', { defaultValue: true });

/**
 * Whether outbound email notifications (Resend) are enabled. Defaults to
 * `true` if a Resend API key is present, otherwise `false`. The notification
 * layer degrades gracefully when this is off.
 */
export const NOTIFICATIONS_ENABLED = readBooleanFlag('ENABLE_NOTIFICATIONS', {
  defaultValue: Boolean(process.env.RESEND_API_KEY),
});

/**
 * Whether rate limiting is enforced. Defaults to `true`. When disabled the
 * rate limit middleware becomes a no-op (useful for load tests or CI).
 */
export const RATE_LIMIT_ENABLED = readBooleanFlag('ENABLE_RATE_LIMIT', { defaultValue: true });

/**
 * Whether the old model-driven pipeline runs: photo triage (/api/analyze),
 * the assistant, forecasts, moderation and embeddings. Off by default, because
 * the product works by rules. The code stays in place behind this flag.
 *
 * Not covered, on purpose: before/after photo comparison (/api/verify) and
 * Kazakh speech recognition (/api/speech-to-text). Both only assist a person.
 */
export const AI_PIPELINE_ENABLED = readBooleanFlag('AI_PIPELINE_ENABLED', { defaultValue: false });

export function getFeatureFlagSnapshot() {
  return {
    aiPipeline: AI_PIPELINE_ENABLED,
    demoAuth: DEMO_AUTH_ENABLED,
    moderation: MODERATION_ENABLED,
    notifications: NOTIFICATIONS_ENABLED,
    rateLimit: RATE_LIMIT_ENABLED,
  };
}
