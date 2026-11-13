/**
 * Each pilot has its own site: the waste sites of Қонаев and «Голос района»
 * of область Абай are deployed separately from the same code. A deployment
 * names its direction in NEXT_PUBLIC_SITE_DIRECTION; without it (local work)
 * the site shows every direction and the picker.
 */
export const SITE_DIRECTION = process.env.NEXT_PUBLIC_SITE_DIRECTION || null;

/** Where "home" is: the site's own direction, or the picker. */
export const SITE_HOME = SITE_DIRECTION ? `/d/${SITE_DIRECTION}` : '/';

/**
 * Whether a page path belongs on this site. Sign-in and invites serve every
 * site; any other page outside the site's direction does not.
 */
export function pathBelongsToSite(pathname, direction = SITE_DIRECTION) {
  if (!direction) return true;
  const own = `/d/${direction}`;
  return (
    pathname === own ||
    pathname.startsWith(`${own}/`) ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/invite/')
  );
}
