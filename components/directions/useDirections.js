'use client';

import { useCallback, useEffect, useState } from 'react';
import { getDirections } from '../../lib/client/api';
import { getDirectionModule } from '../../lib/directions/modules';

/**
 * Active directions the app has a module for. A row whose module isn't in this
 * build is skipped, so data can be added ahead of a deployment without
 * breaking the entry screen.
 */
export function useDirections() {
  const [state, setState] = useState({ items: [], loading: true, error: false });

  const load = useCallback(async () => {
    try {
      const items = await getDirections();
      setState({
        items: items.filter((direction) => getDirectionModule(direction.module)),
        loading: false,
        error: false,
      });
    } catch {
      setState({ items: [], loading: false, error: true });
    }
  }, []);

  useEffect(() => {
    // Runs on mount only; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const retry = useCallback(() => {
    setState({ items: [], loading: true, error: false });
    load();
  }, [load]);

  return { ...state, retry };
}
