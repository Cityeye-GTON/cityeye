// The site has no check that a report point lies in the pilot, so the bot uses
// a box: a fixed one for a territory whose extent is known, otherwise the box
// around the territory's places (the same ones /api/public/places gives).
export const MARGIN_DEG = 0.3;

/**
 * Fixed extents, by territory slug: the whole oblast, with a margin.
 *
 * voice-abai = Абайская область. Its extent was read off the oblast boundary on
 * public maps (OpenStreetMap, the 2022 oblast map), rounded outwards:
 *   south ≈ 46.3° N (Маканчи / Бахты, Урджарский р-н; Аягозский р-н south-west),
 *   north ≈ 51.6° N (Бородулихинский и Бескарагайский р-ны, the Russian border),
 *   west  ≈ 76.6° E (western Абайский р-н around Кайнар, 77.4° E, and Аягозский р-н),
 *   east  ≈ 83.6° E (Кокпектинский р-н, Тарбагатай at the Chinese border).
 * Plus MARGIN_DEG on every side. A box is wider than the oblast: it also takes in
 * a strip of East Kazakhstan (Усть-Каменогорск, 49.95/82.61, falls inside — the
 * oblasts meet along a diagonal no box can follow), of Жетісу and Карагандинская
 * and the Russian border towns. A false accept costs nothing (the appeal goes to
 * Абай staff, who can close it); a false reject turns a real resident away, so
 * the box errs on the wide side.
 */
export const TERRITORY_EXTENTS = {
  'voice-abai': {
    minLat: 46.3 - MARGIN_DEG,
    maxLat: 51.6 + MARGIN_DEG,
    minLng: 76.6 - MARGIN_DEG,
    maxLng: 83.6 + MARGIN_DEG,
  },
};

function placesBox(places) {
  const points = (places ?? []).filter(
    (place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lng),
  );
  if (points.length === 0) return null;
  const lats = points.map((place) => place.lat);
  const lngs = points.map((place) => place.lng);
  return {
    minLat: Math.min(...lats) - MARGIN_DEG,
    maxLat: Math.max(...lats) + MARGIN_DEG,
    minLng: Math.min(...lngs) - MARGIN_DEG,
    maxLng: Math.max(...lngs) + MARGIN_DEG,
  };
}

/**
 * Is the point inside the territory: its fixed extent if it has one, otherwise
 * the box around its places, with a margin?
 * @param {string} slug territory
 * @param {unknown} lat
 * @param {unknown} lng
 * @param {Array<{lat: number, lng: number}>} places used only without a fixed extent
 */
export function isInsideTerritory(slug, lat, lng, places) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const box = Object.hasOwn(TERRITORY_EXTENTS, slug) ? TERRITORY_EXTENTS[slug] : placesBox(places);
  if (!box) return false;
  return lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng;
}
