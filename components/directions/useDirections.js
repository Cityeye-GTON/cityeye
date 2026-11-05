'use client';

import { useMemo } from 'react';
import { getDirections } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { getDirectionModule } from '../../lib/directions/modules';

const FIVE_MINUTES_MS = 300_000;

/**
 * Active directions the app has a module for. A row whose module isn't in this
 * build is skipped, so data can be added ahead of a deployment without
 * breaking the entry screen.
 */
export function useDirections() {
  const { data, error, loading, refresh } = useCachedQuery('directions', getDirections, {
    persist: true,
    staleMs: FIVE_MINUTES_MS,
  });

  const items = useMemo(
    () => (data ?? []).filter((direction) => getDirectionModule(direction.module)),
    [data],
  );

  return { items, loading, error: Boolean(error), retry: () => refresh().catch(() => {}) };
}
