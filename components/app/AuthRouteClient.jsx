'use client';

import SignInPage from '../auth/SignInPage';

/** Every old sign-in address leads to the same form. */
export default function AuthRouteClient() {
  return <SignInPage />;
}
