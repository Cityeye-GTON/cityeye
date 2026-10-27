'use client';

import { useEffect } from 'react';

/**
 * Registers the CityEye service worker once the page is hydrated.
 *
 * Only activates in production builds — a SW on localhost interferes with
 * Next.js fast refresh and causes stale module issues. The check is on
 * `NODE_ENV` rather than hostname so that Vercel preview deploys still
 * exercise the real SW path.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
        console.warn('[sw] register failed:', err?.message);
      });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
  }, []);

  return null;
}
