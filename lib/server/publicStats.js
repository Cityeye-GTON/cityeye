/**
 * The 30-day numbers for the residents' site: solved, in work, average days
 * to solve, overdue, each against the 30 days before. Built only from the
 * public report records, so nothing personal can get into the answer.
 */

const DAY_MS = 86_400_000;
const RECENT_LIMIT = 4;

const time = (value) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

// «Закрыто без работ» is neither solved nor in work.
const isDismissed = (item) => item.status === 'dismissed';
const isResolved = (item) => item.status === 'resolved';

const round1 = (n) => Math.round(n * 10) / 10;

function averageDays(list) {
  const days = list
    .filter((item) => time(item.closed_at) !== null && time(item.created_at) !== null)
    .map((item) => (time(item.closed_at) - time(item.created_at)) / DAY_MS);
  return days.length === 0 ? 0 : round1(days.reduce((a, b) => a + b, 0) / days.length);
}

/** Pure: `items` are readPublicReports records (public fields only). */
export function computeStats(items, { now = Date.now(), periodDays = 30 } = {}) {
  const live = (items ?? []).filter((item) => !isDismissed(item));
  const start = now - periodDays * DAY_MS;
  const prevStart = start - periodDays * DAY_MS;

  const closedBetween = (from, to) =>
    live.filter((item) => {
      const closed = time(item.closed_at);
      return isResolved(item) && closed !== null && closed >= from && closed < to;
    });
  const resolved = closedBetween(start, now + 1);
  const prevResolved = closedBetween(prevStart, start);

  const open = live.filter((item) => !isResolved(item));
  const overdue = (list, at) =>
    list.filter((item) => {
      const due = time(item.due_at);
      return due !== null && due < at;
    }).length;

  // Open at the start of the period: created before it, not closed before it.
  const openAtStart = live.filter((item) => {
    const created = time(item.created_at);
    if (created === null || created >= start) return false;
    const closed = isResolved(item) ? time(item.closed_at) : null;
    return closed === null || closed >= start;
  });

  const recent = resolved
    .filter(
      (item) =>
        item.completion_image_url &&
        time(item.closed_at) !== null &&
        time(item.created_at) !== null,
    )
    .sort((a, b) => time(b.closed_at) - time(a.closed_at))
    .slice(0, RECENT_LIMIT)
    .map((item) => ({
      id: item.id,
      topic: item.type ?? item.title ?? null,
      district: item.district ?? null,
      photo_after: item.completion_image_url,
      days: Math.max(0, Math.round((time(item.closed_at) - time(item.created_at)) / DAY_MS)),
    }));

  return {
    period_days: periodDays,
    resolved: resolved.length,
    in_work: open.length,
    avg_days: averageDays(resolved),
    overdue: overdue(open, now),
    prev: {
      resolved: prevResolved.length,
      in_work: openAtStart.length,
      avg_days: averageDays(prevResolved),
      overdue: overdue(openAtStart, start),
    },
    recent_resolved: recent,
  };
}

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

/** Stats for a territory (and a place in it); null for an unknown territory. */
export async function readPublicStats(slug, placeId) {
  const { readPublicReports, readPublicPlaces } = await import('./publicReports.js');
  const reports = await readPublicReports(slug);
  if (!reports) return null;
  let place = null;
  if (placeId) {
    const territories = await readPublicPlaces();
    place =
      territories
        .find((t) => t.slug === slug)
        ?.places.find((p) => String(p.id) === String(placeId)) ?? null;
  }
  const items = filterByPlace(reports.items, place);
  return {
    ...computeStats(items),
    is_demo_included: items.some((item) => item.is_demo === true),
  };
}
