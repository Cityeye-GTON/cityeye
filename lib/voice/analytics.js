/** Aggregates for public screens. Nothing here identifies a person or an address. */

const MS_PER_DAY = 86_400_000;
// About 500 m at these latitudes: shows a neighbourhood, not a building.
const CELL_DEGREES = 0.005;
// A lone appeal on the public map could point to one household.
const MIN_APPEALS_PER_CELL = 2;
// Problem centers are shown to about 200 m for the same reason.
const CENTER_DEGREES = 0.002;

function snap(value, step) {
  return Math.round(Math.round(value / step) * step * 1e6) / 1e6;
}

export function publicProblemCenter(problem) {
  return {
    lat: snap(problem.center_lat, CENTER_DEGREES),
    lng: snap(problem.center_lng, CENTER_DEGREES),
  };
}

/** Rounded map cells. Cells with too few appeals are left out. */
export function buildPublicCells(appeals) {
  const cells = new Map();
  for (const appeal of appeals) {
    if (appeal.lat == null || appeal.lng == null) continue;
    const lat = snap(appeal.lat, CELL_DEGREES);
    const lng = snap(appeal.lng, CELL_DEGREES);
    const key = `${lat}:${lng}`;
    const cell = cells.get(key) ?? { lat, lng, count: 0 };
    cell.count += 1;
    cells.set(key, cell);
  }
  return [...cells.values()].filter((cell) => cell.count >= MIN_APPEALS_PER_CELL);
}

/**
 * Growth against the same-length period before. Null when there's nothing to
 * compare with: "new" isn't an infinite percentage.
 */
function growthPercent(current, previous) {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

const GROWTH_WORDS = {
  ru: { added: 'новая', same: 'без изменений' },
  kk: { added: 'жаңа', same: 'өзгеріссіз' },
};

export function describeGrowth({ current, previous, growth }, lang = 'ru') {
  const words = GROWTH_WORDS[lang] ?? GROWTH_WORDS.ru;
  if (previous === 0) return current > 0 ? words.added : '—';
  if (growth === 0) return words.same;
  return growth > 0 ? `+${growth}%` : `${growth}%`;
}

/**
 * @param {object} input
 * @param {object[]} input.appeals rows with topic_id, district_id, created_at,
 *   covering at least two periods
 */
export function buildVoiceAnalytics({ appeals, topics, districts, days, now = Date.now() }) {
  const start = now - days * MS_PER_DAY;
  const previousStart = start - days * MS_PER_DAY;
  const topicRows = new Map(
    topics.map((t) => [
      t.id,
      { id: t.id, name: t.name, name_kk: t.name_kk, current: 0, previous: 0 },
    ]),
  );
  const districtRows = new Map(
    districts.map((d) => [d.id, { id: d.id, name: d.name, name_kk: d.name_kk, count: 0 }]),
  );
  let unknownDistrict = 0;
  let total = 0;
  let previousTotal = 0;
  // Appeals per day of the period, oldest first; a day is a UTC calendar day.
  const daily = Array.from({ length: days }, (_, index) => ({
    date: new Date(now - (days - 1 - index) * MS_PER_DAY).toISOString().slice(0, 10),
    appeals: 0,
  }));
  const dayIndex = new Map(daily.map((row, index) => [row.date, index]));

  for (const appeal of appeals) {
    const at = Date.parse(appeal.created_at);
    if (at > now || at < previousStart) continue;
    const topic = topicRows.get(appeal.topic_id);
    if (at < start) {
      previousTotal += 1;
      if (topic) topic.previous += 1;
      continue;
    }
    total += 1;
    const day = dayIndex.get(new Date(at).toISOString().slice(0, 10));
    if (day !== undefined) daily[day].appeals += 1;
    if (topic) topic.current += 1;
    const district = districtRows.get(appeal.district_id);
    if (district) district.count += 1;
    else unknownDistrict += 1;
  }

  return {
    total,
    previousTotal,
    daily,
    unknownDistrict,
    topics: [...topicRows.values()]
      .map((row) => ({ ...row, growth: growthPercent(row.current, row.previous) }))
      .sort((a, b) => b.current - a.current || a.name.localeCompare(b.name, 'ru')),
    districts: [...districtRows.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'),
    ),
  };
}
