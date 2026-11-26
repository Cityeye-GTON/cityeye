/**
 * The residents' feed: which records it lists and in what order. Pure.
 * The place rule is the map's (lib/placeFilter), so for one place the feed
 * and the map hold the same problems; sites are map-only (not appeals).
 */
import { filterByPlace } from '../placeFilter.js';

export const FEED_FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'work', label: 'В работе' },
  { id: 'resolved', label: 'Решено' },
  { id: 'overdue', label: 'Просрочено' },
];

const isResolved = (report) => report?.status === 'resolved';

export function matchesFeedFilter(report, filterId) {
  if (filterId === 'work') return !isResolved(report);
  if (filterId === 'resolved') return isResolved(report);
  if (filterId === 'overdue') return !isResolved(report) && report?.overdue === true;
  return true;
}

const time = (report) => Date.parse(report?.created_at ?? '') || 0;

export function feedItems(reports, place, filterId = 'all') {
  return filterByPlace(
    (reports ?? []).filter((report) => report?.source !== 'waste_site'),
    place,
  )
    .filter((report) => matchesFeedFilter(report, filterId))
    .sort((a, b) => time(b) - time(a));
}

/** «Поддержать» is for «Голос района» problems only. */
export function supportable(report) {
  return report?.source === 'district_voice' && Boolean(report?.problem_id);
}
