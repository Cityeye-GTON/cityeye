'use client';

import { useEffect, useState } from 'react';
import { getTopicReview } from '../../lib/client/api';
import { DIRECTION_DATA_CHANGED } from '../directions/useOverdueCount';

const REFRESH_MS = 60_000;

/** How many appeals wait for a topic check, or null while unknown. A failure just hides it. */
export function useTopicReviewCount(slug, roleId, enabled) {
  const [count, setCount] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    async function load() {
      try {
        const appeals = await getTopicReview(slug, roleId);
        if (!cancelled) setCount(appeals.length);
      } catch {
        if (!cancelled) setCount(null);
      }
    }

    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener(DIRECTION_DATA_CHANGED, load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(DIRECTION_DATA_CHANGED, load);
    };
  }, [slug, roleId, enabled]);

  return enabled ? count : null;
}
