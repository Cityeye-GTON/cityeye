/**
 * What each direction module brings: its roles and its screens. The core only
 * reads this registry, so a new module needs no changes elsewhere.
 *
 * The first screen is where a workspace opens.
 */
export const DIRECTION_MODULES = {
  waste_sites: {
    // Direction role for each account role. Anyone else is a resident.
    accountRoles: { government: 'inspector', business: 'carrier' },
    roles: [
      { id: 'resident', label: 'Житель' },
      { id: 'inspector', label: 'Инспектор' },
      { id: 'carrier', label: 'Перевозчик' },
      { id: 'akimat', label: 'Акимат' },
    ],
    screens: [
      { id: 'map', label: 'Карта', ready: true },
      { id: 'sites', label: 'Площадки', ready: true },
      { id: 'tasks', label: 'Задания', ready: true },
      { id: 'summary', label: 'Сводка для ЖКХ', ready: true },
      { id: 'log', label: 'Журнал', ready: true },
    ],
    mapEmptyText: 'Площадки появятся здесь после импорта списка.',
  },
  district_voice: {
    accountRoles: { government: 'akimat' },
    roles: [
      { id: 'operator', label: 'Оператор' },
      { id: 'service', label: 'Служба' },
      { id: 'akimat', label: 'Акимат' },
    ],
    screens: [
      { id: 'map', label: 'Карта', ready: true },
      { id: 'appeals', label: 'Обращения', ready: true },
      { id: 'topics', label: 'Темы и районы', ready: true },
      { id: 'log', label: 'Журнал', ready: true },
    ],
    mapEmptyText: 'Обращения появятся здесь после ввода или импорта.',
  },
};

export function getDirectionModule(moduleId) {
  return Object.hasOwn(DIRECTION_MODULES, moduleId) ? DIRECTION_MODULES[moduleId] : null;
}

/** Returns the requested screen, the module's first one if none was requested, or null. */
export function resolveDirectionScreen(module, screenId) {
  if (!module) return null;
  if (!screenId) return module.screens[0];
  return module.screens.find((screen) => screen.id === screenId) ?? null;
}

/** A saved role can be stale or from another module, so fall back to the first one. */
export function resolveDirectionRole(module, roleId) {
  if (!module) return null;
  return module.roles.find((role) => role.id === roleId) ?? module.roles[0];
}
