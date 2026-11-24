/**
 * Which records belong to a place the resident chose. Pure, shared by the
 * server's numbers (/api/public/stats) and the residents' map, so the strip
 * above the map and the dots on it always count the same records.
 */

// Radius around a place centre by its map zoom: a wide view takes a wide area.
function radiusKm(zoom) {
  if (zoom <= 12) return 15;
  if (zoom === 13) return 8;
  return 3;
}

function distanceKm(aLat, aLng, bLat, bLng) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// Places that are rows of the territory's districts: a report names its own.
const BY_DISTRICT = new Set(['district', 'city']);

/**
 * Reports of one place. A district or a city (both are districts of the
 * territory, e.g. Семей, Курчатов) keeps the reports of that district; a
 * village, or a report without district info, is judged by distance from the
 * place centre within the radius of the place's zoom. No place keeps the
 * whole territory.
 */
export function filterByPlace(items, place) {
  if (!place) return items;
  const radius = radiusKm(place.zoom);
  return items.filter((item) => {
    if (BY_DISTRICT.has(place.kind) && item.district_id) return item.district_id === place.id;
    return (
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lng) &&
      distanceKm(place.lat, place.lng, item.lat, item.lng) <= radius
    );
  });
}

/** The stored choice «Вся область»: the whole territory, no place. */
export const WHOLE_TERRITORY = 'all';

/**
 * The place a stored choice stands for. «Вся область» (only where there is
 * more than one place) is no place: the whole territory. An unknown or empty
 * choice is the first place.
 */
export function resolvePlace(places, placeId) {
  const list = places ?? [];
  if (placeId === WHOLE_TERRITORY && list.length > 1) return { place: null, whole: true };
  return { place: list.find((item) => item.id === placeId) ?? list[0] ?? null, whole: false };
}
