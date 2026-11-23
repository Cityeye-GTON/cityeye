/**
 * One code, several sites:
 *   - the residents' site (NEXT_PUBLIC_SITE_MODE=public): every territory, no
 *     staff screens; a visitor is always a resident;
 *   - a staff site per pilot (the default mode): its direction is named in
 *     NEXT_PUBLIC_SITE_DIRECTION, and only staff work there.
 * Without either (local work) the site shows every direction and the picker.
 */
export const SITE_MODE = process.env.NEXT_PUBLIC_SITE_MODE === 'public' ? 'public' : 'staff';
export const IS_PUBLIC_SITE = SITE_MODE === 'public';
export const SITE_DIRECTION = IS_PUBLIC_SITE
  ? null
  : process.env.NEXT_PUBLIC_SITE_DIRECTION || null;

/** The territory a resident lands on first. */
export const DEFAULT_TERRITORY = process.env.NEXT_PUBLIC_DEFAULT_TERRITORY || 'voice-abai';

/** Pages of the residents' site: the original CityEye. */
export const PUBLIC_PAGES = ['/map', '/feed', '/report', '/privacy', '/my'];

/** Path prefixes of the residents' site: a ticket's status page. */
const PUBLIC_PREFIXES = ['/status/'];

/** Where "home" is: the default territory, the site's own direction, or the picker. */
export const SITE_HOME = IS_PUBLIC_SITE ? '/map' : SITE_DIRECTION ? `/d/${SITE_DIRECTION}` : '/';

/** Each territory's staff site, for the «Вход для сотрудников» link. */
const STAFF_SITES = {
  'voice-abai': 'https://abai.cityeye-mvp.workers.dev',
  'waste-konaev': 'https://konaev.cityeye-mvp.workers.dev',
};

export function staffSignInUrl(slug) {
  const origin = IS_PUBLIC_SITE ? STAFF_SITES[slug] : null;
  return origin ? `${origin}/auth/sign-in` : '/auth/sign-in';
}

/**
 * Whether a page path belongs on this site. On the residents' site: its map,
 * feed and form. On a staff site: its direction, plus sign-in and invites.
 */
export function pathBelongsToSite(pathname, direction = SITE_DIRECTION, mode = SITE_MODE) {
  if (mode === 'public') {
    return (
      PUBLIC_PAGES.includes(pathname.replace(/\/$/, '')) ||
      PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
    );
  }
  if (!direction) return true;
  const own = `/d/${direction}`;
  return (
    pathname === own ||
    pathname.startsWith(`${own}/`) ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/invite/')
  );
}
