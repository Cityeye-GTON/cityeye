'use client';

import { useEffect, useState } from 'react';
import { getDirectionAlerts } from '../../lib/client/api';

const REFRESH_MS = 60_000;

/** Screens announce this after changing data, so the header count stays true. */
export const DIRECTION_DATA_CHANGED = 'cityeye:direction-data-changed';

export function announceDirectionDataChanged() {
  window.dispatchEvent(new Event(DIRECTION_DATA_CHANGED));
}

/** Overdue count for a direction, or null while unknown. A failure just hides it. */
export function useOverdueCount(slug, enabled) {
  const [overdue, setOverdue] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    async function load() {
      try {
        const { overdue: count } = await getDirectionAlerts(slug);
        if (!cancelled) setOverdue(count);
      } catch {
        if (!cancelled) setOverdue(null);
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
  }, [slug, enabled]);

  return enabled ? overdue : null;
}
