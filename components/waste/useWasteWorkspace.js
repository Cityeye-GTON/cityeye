'use client';

import { useCallback } from 'react';
import { getWasteWorkspace } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { announceDirectionDataChanged } from '../directions/useOverdueCount';

export function useWasteWorkspace(slug, roleId) {
  const fetcher = useCallback(() => getWasteWorkspace(slug, roleId), [slug, roleId]);
  const { data, error, loading, refresh } = useCachedQuery(`waste:${slug}`, fetcher, {
    persist: true,
  });

  // After someone changes something: wait for the new data, and update the counter.
  const refreshAfterChange = useCallback(async () => {
    await refresh().catch(() => {});
    announceDirectionDataChanged();
  }, [refresh]);

  return { data: data ?? null, loading, error: Boolean(error), refresh: refreshAfterChange };
}
