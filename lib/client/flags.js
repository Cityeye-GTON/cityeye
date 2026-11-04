/**
 * Client mirror of AI_PIPELINE_ENABLED in lib/server/featureFlags.js.
 * Off by default: statuses, deadlines and routing work by rules. Photo
 * comparison and Kazakh speech recognition are separate and stay available.
 */
export const AI_PIPELINE_ENABLED =
  (process.env.NEXT_PUBLIC_AI_PIPELINE_ENABLED || '').trim().toLowerCase() === 'true';
