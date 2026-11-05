'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

const STORAGE_PREFIX = 'cityeye_cache:';
const DEFAULT_STALE_MS = 30_000;
const EMPTY = { data: undefined, error: null, fetchedAt: 0 };

const entries = new Map();
const pending = new Map();
const listeners = new Map();

function readStored(key) {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStored(key, entry) {
  try {
    window.sessionStorage.setItem(
      STORAGE_PREFIX + key,
      JSON.stringify({ data: entry.data, error: null, fetchedAt: entry.fetchedAt }),
    );
  } catch {
    // Storage full or disabled: the page just loads from the network next time.
  }
}

function getEntry(key, persist) {
  if (!entries.has(key)) {
    const stored = persist ? readStored(key) : null;
    entries.set(key, stored ?? EMPTY);
  }
  return entries.get(key);
}

function publish(key, entry) {
  entries.set(key, entry);
  listeners.get(key)?.forEach((listener) => listener());
}

/** One request per key at a time. A failure keeps the data already on screen. */
function load(key, fetcher, persist) {
  if (pending.has(key)) return pending.get(key);

  const request = fetcher()
    .then((data) => {
      const entry = { data, error: null, fetchedAt: Date.now() };
      publish(key, entry);
      if (persist) writeStored(key, entry);
      return data;
    })
    .catch((error) => {
      publish(key, { ...getEntry(key, persist), error });
      throw error;
    })
    .finally(() => pending.delete(key));

  pending.set(key, request);
  return request;
}

/**
 * Show what's already known at once, and refresh behind it when it's old.
 *
 * @param {string} key what is being asked for; the same key shares one result
 * @param {() => Promise<any>} fetcher
 * @param {object} [options]
 * @param {number} [options.staleMs] how long a result is good without refreshing
 * @param {boolean} [options.persist] keep it for this tab's session. Public data only.
 * @param {boolean} [options.keepPrevious] while a new key loads, keep showing the last result
 */
export function useCachedQuery(
  key,
  fetcher,
  { staleMs = DEFAULT_STALE_MS, persist = false, keepPrevious = false } = {},
) {
  const subscribe = useCallback(
    (listener) => {
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(listener);
      return () => listeners.get(key)?.delete(listener);
    },
    [key],
  );
  const entry = useSyncExternalStore(
    subscribe,
    () => getEntry(key, persist),
    () => EMPTY,
  );

  const [previous, setPrevious] = useState(undefined);
  if (keepPrevious && entry.data !== undefined && entry.data !== previous) {
    setPrevious(entry.data);
  }

  const refresh = useCallback(() => load(key, fetcher, persist), [key, fetcher, persist]);

  useEffect(() => {
    const revalidate = () => {
      if (Date.now() - getEntry(key, persist).fetchedAt > staleMs) {
        load(key, fetcher, persist).catch(() => {});
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') revalidate();
    };

    revalidate();
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key, fetcher, persist, staleMs]);

  const data = entry.data ?? (keepPrevious ? previous : undefined);
  return {
    data,
    // An error matters only when there is nothing to show instead.
    error: data === undefined ? entry.error : null,
    loading: data === undefined && !entry.error,
    refresh,
  };
}
