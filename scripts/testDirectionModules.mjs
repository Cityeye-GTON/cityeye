#!/usr/bin/env node
/** Unit tests for lib/directions/modules.js. Run: node scripts/testDirectionModules.mjs */
import {
  canSeeAlerts,
  canSeeScreen,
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

console.log('visibility by role');
for (const [id, directionModule] of Object.entries(DIRECTION_MODULES)) {
  assert(!directionModule.screens[0].roles, `${id}: everyone can open the first screen`);
  // 'resident' is anyone without a role in the direction, so every module knows it.
  const known = new Set(['resident', ...directionModule.roles.map((role) => role.id)]);
  assert(
    directionModule.screens.every((screen) =>
      (screen.roles ?? []).every((role) => known.has(role)),
    ),
    `${id}: screens name only real roles`,
  );
  assert(
    directionModule.screens.some((screen) => screen.id === directionModule.alerts.screen),
    `${id}: alerts lead to a real screen`,
  );
}
const screen = (moduleId, screenId) =>
  DIRECTION_MODULES[moduleId].screens.find((item) => item.id === screenId);
assert(canSeeScreen(screen('waste_sites', 'map'), 'resident'), 'resident sees the map');
assert(
  canSeeScreen(screen('district_voice', 'report'), 'resident'),
  'resident can send an appeal from the site',
);
assert(
  !canSeeScreen(screen('district_voice', 'feed'), 'akimat'),
  'staff tabs leave out the residents feed',
);
for (const moduleId of ['waste_sites', 'district_voice']) {
  const leaderScreens = DIRECTION_MODULES[moduleId].screens.filter((item) =>
    canSeeScreen(item, 'leader'),
  );
  assert(
    leaderScreens.some((item) => item.id === 'log'),
    `${moduleId}: the leadership sees the journal`,
  );
  assert(
    !leaderScreens.some((item) => item.id === 'settings'),
    `${moduleId}: the leadership does not change rule settings`,
  );
}
assert(
  DIRECTION_MODULES.district_voice.homeScreens.leader === 'dashboard',
  'the leadership starts on the dashboard',
);
assert(!canSeeScreen(screen('waste_sites', 'tasks'), 'resident'), 'resident does not see tasks');
assert(
  !canSeeScreen(screen('waste_sites', 'log'), 'resident'),
  'resident does not see the journal',
);
assert(canSeeScreen(screen('waste_sites', 'tasks'), 'carrier'), 'carrier sees tasks');
assert(
  !canSeeScreen(screen('waste_sites', 'summary'), 'carrier'),
  'carrier does not see the summary',
);
// Residents follow problems on their own site (the feed); the staff list is for staff.
assert(
  !canSeeScreen(screen('district_voice', 'topics'), 'resident'),
  'residents see the feed, not the staff problem list',
);
for (const [moduleId, roleId] of [
  ['district_voice', 'leader'],
  ['district_voice', 'akimat'],
  ['district_voice', 'service'],
  ['district_voice', 'operator'],
  ['waste_sites', 'leader'],
  ['waste_sites', 'akimat'],
  ['waste_sites', 'inspector'],
  ['waste_sites', 'carrier'],
]) {
  const main = DIRECTION_MODULES[moduleId].screens.filter(
    (item) => !item.secondary && canSeeScreen(item, roleId),
  );
  assert(main.length <= 4, `${moduleId}/${roleId}: at most 4 main menu items (${main.length})`);
}
console.log('situation center');
for (const moduleId of ['waste_sites', 'district_voice']) {
  const situation = screen(moduleId, 'situation');
  assert(Boolean(situation), `${moduleId}: has the situation center`);
  assert(
    JSON.stringify([...(situation?.roles ?? [])].sort()) === JSON.stringify(['akimat', 'leader']),
    `${moduleId}: situation center is for akimat and leader only`,
  );
  assert(
    situation?.label === 'Ситуационный центр' && situation?.label_kk === 'Жағдай орталығы',
    `${moduleId}: situation center is named in both languages`,
  );
  assert(situation?.ready === true, `${moduleId}: situation center is ready`);
  // Placement must not depend on where the entry sits in the array.
  const log = screen(moduleId, 'log');
  assert(
    Number.isFinite(situation?.order) && situation.order < (log?.order ?? 5),
    `${moduleId}: situation center has its own order, before the journal`,
  );
  for (const roleId of ['resident', 'operator', 'service', 'inspector', 'carrier']) {
    assert(!canSeeScreen(situation, roleId), `${moduleId}: ${roleId} does not see it`);
  }
}
assert(
  !canSeeScreen(screen('district_voice', 'appeals'), 'resident'),
  'public does not see appeals',
);
assert(canSeeScreen(null, 'resident'), 'unknown screen is handled elsewhere');
assert(!canSeeAlerts(DIRECTION_MODULES.waste_sites, 'resident'), 'resident gets no alerts');
assert(canSeeAlerts(DIRECTION_MODULES.waste_sites, 'carrier'), 'carrier gets alerts');

console.log('telegram invites');
for (const [id, directionModule] of Object.entries(DIRECTION_MODULES)) {
  // Overdue-message recipients are invited per level in their own settings section.
  assert(
    !(directionModule.telegramInvites ?? []).includes('escalation'),
    `${id}: no general invite for overdue messages`,
  );
}
assert(
  DIRECTION_MODULES.waste_sites.telegramInvites.includes('carrier'),
  'waste_sites still invites carriers',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
