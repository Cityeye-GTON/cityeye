#!/usr/bin/env node
/** Tests for how forecasts are worded. Run: node scripts/testForecast.mjs */
import { daysUntil, findPeakWeekday, forecastWhenKey, usualDays } from '../lib/waste/forecast.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

// 22:00 UTC on the 5th is already 03:00 on the 6th in Kazakhstan.
const NOW = Date.parse('2026-11-05T22:00:00Z');
assert(daysUntil('2026-11-06T05:00:00Z', NOW) === 0, 'days count in local time');
assert(forecastWhenKey('2026-11-06T05:00:00Z', NOW) === 'forecast.today', 'later today');
assert(forecastWhenKey('2026-11-07T05:00:00Z', NOW) === 'forecast.tomorrow', 'tomorrow');
assert(forecastWhenKey('2026-11-09T05:00:00Z', NOW) === 'forecast.later', 'further off');
assert(forecastWhenKey('2026-11-04T05:00:00Z', NOW) === 'forecast.past', 'already past');

assert(usualDays(50) === 2, 'hours become days');
assert(usualDays(60) === 2.5, 'to the half day');
assert(usualDays(3) === 0.5, 'never less than half a day');

const days = (counts) => counts.map((count, index) => ({ id: index, count }));
assert(findPeakWeekday(days([1, 1, 1, 1, 1, 1, 1])) === null, 'too few reports say nothing');
assert(findPeakWeekday(days([5, 5, 5, 5, 5, 5, 5])) === null, 'an even week has no peak');
assert(findPeakWeekday(days([2, 2, 2, 2, 20, 2, 2]))?.id === 4, 'finds the day that stands out');
assert(findPeakWeekday([]) === null, 'no data has no peak');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
