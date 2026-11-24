/**
 * The 30-day numbers for the residents' site: solved, in work, average days
 * to solve, overdue, each against the 30 days before. Built only from the
 * public report records, so nothing personal can get into the answer.
 */

import { filterByPlace } from '../placeFilter.js';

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
      // Waste tasks have no district: the site's address (public on the map) instead.
      district: item.district ?? item.address ?? null,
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

// The place filter is shared with the residents' map, so both count the same records.
export { filterByPlace };

/**
 * Stats for a territory (and a place in it). null for an unknown territory;
 * `{ unknownPlace: true }` for a place the territory does not have, so a
 * mistyped place is not silently answered with the whole territory.
 */
export async function readPublicStats(slug, placeId) {
  const { readPublicReports, readPublicPlaces } = await import('./publicReports.js');
  // Both are remembered for a minute; read together, not one after the other.
  const [reports, territories] = await Promise.all([
    readPublicReports(slug),
    placeId ? readPublicPlaces() : null,
  ]);
  if (!reports) return null;
  let place = null;
  if (placeId) {
    place =
      territories
        .find((t) => t.slug === slug)
        ?.places.find((p) => String(p.id) === String(placeId)) ?? null;
    if (!place) return { unknownPlace: true };
  }
  const items = filterByPlace(reports.items, place);
  return {
    ...computeStats(items),
    is_demo_included: items.some((item) => item.is_demo === true),
  };
}
