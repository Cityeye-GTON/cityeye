'use client';

import { useCallback, useEffect, useState } from 'react';
import { getWasteWorkspace } from '../../lib/client/api';
import { announceDirectionDataChanged } from '../directions/useOverdueCount';

export function useWasteWorkspace(slug) {
  const [state, setState] = useState({ data: null, loading: true, error: false });

  const refresh = useCallback(async () => {
    try {
      const data = await getWasteWorkspace(slug);
      setState({ data, loading: false, error: false });
      announceDirectionDataChanged();
    } catch {
      setState((current) => ({ ...current, loading: false, error: !current.data }));
    }
  }, [slug]);

  useEffect(() => {
    // Runs on mount only; `refresh` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, [refresh]);

  return { ...state, refresh };
}
