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

/**
 * Reports of one place. A district place keeps the reports of that district;
 * a city, a village, or a report without district info is judged by distance
 * from the place centre within the radius of the place's zoom. No place (or an
 * unknown one) keeps the whole territory.
 */
export function filterByPlace(items, place) {
  if (!place) return items;
  const radius = radiusKm(place.zoom);
  return items.filter((item) => {
    if (place.kind === 'district' && item.district_id) return item.district_id === place.id;
    return (
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lng) &&
      distanceKm(place.lat, place.lng, item.lat, item.lng) <= radius
    );
  });
}
