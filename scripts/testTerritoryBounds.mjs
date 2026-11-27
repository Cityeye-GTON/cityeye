#!/usr/bin/env node
/** Tests for the «point inside the pilot» check. Run: node scripts/testTerritoryBounds.mjs */
import { isInsideTerritory, MARGIN_DEG } from '../lib/server/territoryBounds.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

// Places of the territory, as /api/public/places gives them (the live district centres).
const abai = [
  { lat: 50.4111, lng: 80.2275 },
  { lat: 50.75, lng: 78.9 },
  { lat: 47.97, lng: 80.44 },
];

console.log('Абайская область: the whole oblast is inside');
for (const [name, lat, lng] of [
  ['Семей', 50.41, 80.23],
  ['Курчатов', 50.75, 78.54],
  ['Аягоз', 47.97, 80.44],
  ['Караул', 48.95, 79.25],
  ['Бородулиха', 50.72, 80.93],
  ['Маканчи', 46.8, 82.0],
  ['Бахты', 46.66, 82.74],
  ['Кайнар (western Абайский район)', 49.2, 77.4],
  ['the far west of Абайский район', 49.0, 76.7],
  ['the north of Бородулихинский район', 51.4, 81.0],
  ['Кокпекты', 48.75, 82.37],
]) {
  assert(isInsideTerritory('voice-abai', lat, lng, abai), `${name} is inside`);
}
assert(
  isInsideTerritory('voice-abai', 49.0, 76.7, []),
  'the fixed extent needs no places (none listed: still inside)',
);

console.log('outside');
for (const [name, lat, lng] of [
  ['Алматы', 43.24, 76.89],
  ['Астана', 51.17, 71.45],
  ['Павлодар', 52.29, 76.97],
  ['Балхаш', 46.85, 74.98],
  ['Барнаул', 53.35, 83.78],
]) {
  assert(!isInsideTerritory('voice-abai', lat, lng, abai), `${name} is outside`);
}
// No box can follow the diagonal border with East Kazakhstan: a false accept is
// the cheaper mistake (see TERRITORY_EXTENTS).
assert(
  isInsideTerritory('voice-abai', 49.95, 82.61, abai),
  'Усть-Каменогорск is accepted (documented: the box cannot cut it off)',
);

console.log('a territory without a fixed extent: the box around its places');
const other = [
  { lat: 50.4111, lng: 80.2275 },
  { lat: 50.75, lng: 78.9 },
];
assert(MARGIN_DEG === 0.3, 'margin is 0.3 degrees');
assert(isInsideTerritory('voice-other', 50.75, 78.65, other), 'a point inside the margin counts');
assert(
  !isInsideTerritory('voice-other', 50.75, 78.55, other),
  'a point beyond the margin does not',
);
assert(!isInsideTerritory('voice-other', 50.41, 80.23, []), 'no places: nothing is inside');
assert(!isInsideTerritory('voice-other', 50.41, 80.23, undefined), 'missing places: outside');
assert(
  !isInsideTerritory('voice-other', 50.41, 80.23, [{ lat: null, lng: 'x' }]),
  'places without coordinates are ignored',
);

console.log('not numbers');
assert(!isInsideTerritory('voice-abai', Number.NaN, 80.23, abai), 'NaN is outside');
assert(!isInsideTerritory('voice-abai', '50.41', 80.23, abai), 'a string is outside');
assert(!isInsideTerritory('voice-abai', null, null, abai), 'null is outside');
assert(!isInsideTerritory('voice-abai', Infinity, 80.23, abai), 'Infinity is outside');

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
