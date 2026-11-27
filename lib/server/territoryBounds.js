// The site has no check that a report point lies in the pilot, so the bot uses
// the box around the territory's places (the same ones /api/public/places gives).
export const MARGIN_DEG = 0.3;

/**
 * Is the point inside the box around the territory's places, with a margin?
 * @param {string} slug territory (kept for callers and logs; the places already belong to it)
 * @param {unknown} lat
 * @param {unknown} lng
 * @param {Array<{lat: number, lng: number}>} places
 */
export function isInsideTerritory(slug, lat, lng, places) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const points = (places ?? []).filter(
    (place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lng),
  );
  if (points.length === 0) return false;
  const lats = points.map((place) => place.lat);
  const lngs = points.map((place) => place.lng);
  return (
    lat >= Math.min(...lats) - MARGIN_DEG &&
    lat <= Math.max(...lats) + MARGIN_DEG &&
    lng >= Math.min(...lngs) - MARGIN_DEG &&
    lng <= Math.max(...lngs) + MARGIN_DEG
  );
}
