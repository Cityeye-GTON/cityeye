/**
 * The «Проверить тему» queue: appeals whose topic was suggested from the
 * resident's own words wait here for an operator. Pure, for screens and tests.
 */

// Who may confirm a topic. The database checks the same (voice_confirm_topic).
export const REVIEW_ROLES = ['operator', 'akimat'];

// Limits are checked again in direction_update_settings.
export const REVIEW_HOURS_DEFAULT = 4;
export const REVIEW_HOURS_MIN = 1;
export const REVIEW_HOURS_MAX = 48;

/** Oldest first: they go on unchecked soonest. A copy; the input stays as it was. */
export function sortReviewQueue(appeals) {
  return [...(appeals ?? [])].sort(
    (a, b) =>
      Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(b.id),
  );
}

/** Text keys shown next to the suggested topic. */
export function reviewNotes(appeal) {
  return appeal?.topic_confidence === 'low'
    ? ['review.suggested', 'review.unsure']
    : ['review.suggested'];
}

export function reviewHoursValid(value) {
  return Number.isInteger(value) && value >= REVIEW_HOURS_MIN && value <= REVIEW_HOURS_MAX;
}

/** Hours after which a suggested topic goes on unchecked. */
export function reviewHours(settings) {
  const value = settings?.topic_review_hours;
  return reviewHoursValid(value) ? value : REVIEW_HOURS_DEFAULT;
}
