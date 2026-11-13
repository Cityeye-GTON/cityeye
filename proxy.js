import { NextResponse } from 'next/server';
import { SITE_HOME, pathBelongsToSite } from './lib/site.js';

/**
 * A site deployed for one direction sends every other page (the picker, the
 * other direction, the old Almaty screens) to its own direction.
 */
export function proxy(request) {
  if (pathBelongsToSite(request.nextUrl.pathname)) return NextResponse.next();
  return NextResponse.redirect(new URL(SITE_HOME, request.url));
}

export const config = {
  // Pages only: API routes, build files and anything with an extension pass.
  matcher: ['/((?!api/|_next/|assets/|.*\\.[a-z0-9]+$).*)'],
};
