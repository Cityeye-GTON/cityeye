/**
 * Pure rules of the situation screen, kept apart from React so they can be tested.
 */

/** How many "no access" answers in a row lock the screen. */
export const DENIALS_TO_LOCK = 2;

export const INITIAL_ACCESS = Object.freeze({ denials: 0, denied: false });

/**
 * One 401/403 may be a hiccup on the way: the old figures stay and the screen
 * asks again. Only two in a row lock it on "Нет доступа". A good answer resets
 * the count; a network error or 5xx neither counts nor resets.
 *
 * @param {{ denials: number, denied: boolean }} prev
 * @param {number} status HTTP status of the latest answer (200 for success)
 */
export function nextAccessState(prev, status) {
  if (prev.denied) return prev;
  if (status === 401 || status === 403) {
    const denials = prev.denials + 1;
    return { denials, denied: denials >= DENIALS_TO_LOCK };
  }
  if (status >= 200 && status < 300) return prev.denials === 0 ? prev : INITIAL_ACCESS;
  return prev;
}
