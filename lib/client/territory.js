'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { useDirections } from '../../components/directions/useDirections';
import { DEFAULT_TERRITORY } from '../site';

/**
 * The territory a resident looks at on the residents' site (область Абай,
 * Қонаев…). Kept in this browser, shared by the map, the feed and the form.
 */

const KEY = 'cityeye_territory';
const EVENT = 'cityeye-territory';

function read() {
  if (typeof window === 'undefined') return DEFAULT_TERRITORY;
  return window.localStorage.getItem(KEY) || DEFAULT_TERRITORY;
}

function subscribe(callback) {
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

/** Just the slug: enough for loading data, no directory request. */
export function useTerritorySlug() {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_TERRITORY);
}

export function setTerritorySlug(slug) {
  window.localStorage.setItem(KEY, slug);
  window.dispatchEvent(new Event(EVENT));
}

/** The territory with its map position and names, and the list to choose from. */
export function useTerritory() {
  const slug = useTerritorySlug();
  const { items } = useDirections();
  const territory = items.find((item) => item.slug === slug) ?? items[0] ?? null;
  const setTerritory = useCallback((next) => setTerritorySlug(next), []);
  return { slug: territory?.slug ?? slug, territory, territories: items, setTerritory };
}
