#!/usr/bin/env node
/** Tests for the «point inside the pilot» check. Run: node scripts/testTerritoryBounds.mjs */
import { isInsideTerritory, MARGIN_DEG } from '../lib/server/territoryBounds.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

// Places of the territory, as /api/public/places gives them.
const abai = [
  { lat: 50.4111, lng: 80.2275 },
  { lat: 49.95, lng: 82.61 },
  { lat: 50.75, lng: 78.9 },
];

assert(MARGIN_DEG === 0.3, 'margin is 0.3 degrees');
assert(isInsideTerritory('voice-abai', 50.41, 80.23, abai), 'Semey is inside voice-abai');
assert(!isInsideTerritory('voice-abai', 43.24, 76.89, abai), 'Almaty is outside voice-abai');
assert(isInsideTerritory('voice-abai', 50.75, 78.65, abai), 'a point inside the margin counts');
assert(!isInsideTerritory('voice-abai', 50.75, 78.55, abai), 'a point beyond the margin does not');
assert(!isInsideTerritory('voice-abai', Number.NaN, 80.23, abai), 'NaN is outside');
assert(!isInsideTerritory('voice-abai', '50.41', 80.23, abai), 'a string is outside');
assert(!isInsideTerritory('voice-abai', null, null, abai), 'null is outside');
assert(!isInsideTerritory('voice-abai', Infinity, 80.23, abai), 'Infinity is outside');
assert(!isInsideTerritory('voice-abai', 50.41, 80.23, []), 'no places: nothing is inside');
assert(!isInsideTerritory('voice-abai', 50.41, 80.23, undefined), 'missing places: outside');
assert(
  !isInsideTerritory('voice-abai', 50.41, 80.23, [{ lat: null, lng: 'x' }]),
  'places without coordinates are ignored',
);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
