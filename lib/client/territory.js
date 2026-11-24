'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { useDirections } from '../../components/directions/useDirections';
import { DEFAULT_TERRITORY } from '../site';
import { WHOLE_TERRITORY, resolvePlace } from '../placeFilter';

export { WHOLE_TERRITORY };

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

// --- Places inside a territory (a town, a district seat), from /api/public/places.

const PLACE_KEY = 'cityeye_place';
let placesPromise = null;
let placesCache = null;
let placesFailures = 0;
const placesListeners = new Set();
// A cold server can fail the first read; try again a few times before the
// picker gives up on the places (then it shows the whole territory).
const PLACES_RETRIES = 3;
const PLACES_RETRY_MS = 1500;

function loadPlaces() {
  if (!placesPromise) {
    placesPromise = fetch('/api/public/places')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        placesCache = json.territories ?? [];
        placesListeners.forEach((listener) => listener());
        return placesCache;
      })
      .catch(() => {
        placesPromise = null;
        placesFailures += 1;
        if (placesFailures <= PLACES_RETRIES) {
          window.setTimeout(() => {
            if (placesListeners.size > 0) loadPlaces();
          }, PLACES_RETRY_MS * placesFailures);
        }
        return [];
      });
  }
  return placesPromise;
}

function subscribePlaces(callback) {
  placesListeners.add(callback);
  loadPlaces();
  return () => placesListeners.delete(callback);
}

/** Every territory with its places; empty until loaded. */
export function usePublicPlaces() {
  return (
    useSyncExternalStore(
      subscribePlaces,
      () => placesCache,
      () => null,
    ) ?? []
  );
}

function readPlaceId() {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(PLACE_KEY) || '';
}

/** Choose a territory and a place in it (or WHOLE_TERRITORY) at once. */
export function choosePlace(slug, placeId) {
  window.localStorage.setItem(PLACE_KEY, placeId ?? '');
  setTerritorySlug(slug);
}

/**
 * The chosen place of the current territory, or its first place. «Вся
 * область» (only where there is more than one place) gives `place: null` and
 * `whole: true`: the map, the numbers and the form take the whole territory.
 */
export function useCurrentPlace() {
  const slug = useTerritorySlug();
  const placeId = useSyncExternalStore(subscribe, readPlaceId, () => '');
  const territories = usePublicPlaces();
  const territory = territories.find((item) => item.slug === slug) ?? null;
  const places = territory?.places ?? [];
  const { place, whole } = resolvePlace(places, placeId);
  return { territory, place, places, territories, whole };
}

/** The territory with its map position and names, and the list to choose from. */
export function useTerritory() {
  const slug = useTerritorySlug();
  const { items } = useDirections();
  const territory = items.find((item) => item.slug === slug) ?? items[0] ?? null;
  const setTerritory = useCallback((next) => setTerritorySlug(next), []);
  return { slug: territory?.slug ?? slug, territory, territories: items, setTerritory };
}
