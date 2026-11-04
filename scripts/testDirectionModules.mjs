#!/usr/bin/env node
/** Unit tests for lib/directions/modules.js. Run: node scripts/testDirectionModules.mjs */
import {
  DIRECTION_MODULES,
  getDirectionModule,
  resolveDirectionRole,
  resolveDirectionScreen,
} from '../lib/directions/modules.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

for (const [id, directionModule] of Object.entries(DIRECTION_MODULES)) {
  const screens = directionModule.screens.map((screen) => screen.id);
  const roles = directionModule.roles.map((role) => role.id);
  assert(screens[0] === 'map', `${id}: opens on its map`);
  assert(new Set(screens).size === screens.length, `${id}: screen ids are unique`);
  assert(roles.length > 0 && new Set(roles).size === roles.length, `${id}: role ids are unique`);
  assert(Boolean(directionModule.mapEmptyText), `${id}: has an empty-map text`);
}

const waste = getDirectionModule('waste_sites');
assert(getDirectionModule('unknown') === null, 'unknown module is null');
assert(getDirectionModule('constructor') === null, 'object prototype keys are not modules');
assert(resolveDirectionScreen(waste, undefined).id === 'map', 'no screen opens the first one');
assert(resolveDirectionScreen(waste, 'tasks').id === 'tasks', 'known screen resolves');
assert(resolveDirectionScreen(waste, 'topics') === null, "another module's screen is rejected");
assert(resolveDirectionRole(waste, 'carrier').id === 'carrier', 'known role resolves');
assert(resolveDirectionRole(waste, 'operator').id === 'resident', 'foreign role falls back');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
