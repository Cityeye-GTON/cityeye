/**
 * What each direction module brings: its roles and its screens. The core only
 * reads this registry, so a new module needs no changes elsewhere.
 *
 * The first screen is where a workspace opens, so it must be open to everyone.
 * A screen without `roles` is visible to all. This decides what people see;
 * what they may do is enforced on the server.
 */
export const DIRECTION_MODULES = {
  waste_sites: {
    // Direction role for each account role. Anyone else is a resident.
    accountRoles: { government: 'inspector', business: 'carrier' },
    roles: [
      { id: 'resident', label: 'Житель', label_kk: 'Тұрғын' },
      { id: 'inspector', label: 'Инспектор', label_kk: 'Инспектор' },
      { id: 'carrier', label: 'Перевозчик', label_kk: 'Тасымалдаушы' },
      { id: 'akimat', label: 'Акимат', label_kk: 'Әкімдік' },
    ],
    screens: [
      { id: 'map', label: 'Карта', label_kk: 'Карта', shortLabel_kk: 'Карта', ready: true },
      {
        id: 'sites',
        label: 'Площадки',
        label_kk: 'Алаңдар',
        shortLabel_kk: 'Алаңдар',
        ready: true,
        roles: ['inspector', 'carrier', 'akimat'],
      },
      {
        id: 'tasks',
        label: 'Задания',
        label_kk: 'Тапсырмалар',
        shortLabel_kk: 'Тапсырма',
        ready: true,
        roles: ['inspector', 'carrier', 'akimat'],
      },
      {
        id: 'summary',
        label: 'Сводка для ЖКХ',
        label_kk: 'ТКШ жиынтығы',
        shortLabel_kk: 'Жиынтық',
        shortLabel: 'Сводка',
        ready: true,
        roles: ['inspector', 'akimat'],
      },
      {
        id: 'log',
        label: 'Журнал',
        label_kk: 'Журнал',
        shortLabel_kk: 'Журнал',
        ready: true,
        roles: ['inspector', 'akimat'],
      },
      {
        id: 'settings',
        label: 'Настройки',
        label_kk: 'Баптаулар',
        shortLabel_kk: 'Баптау',
        shortLabel: 'Настр.',
        ready: true,
        roles: ['inspector', 'akimat'],
      },
    ],
    // Who sees the overdue count in the header, and where it leads.
    alerts: { roles: ['inspector', 'carrier', 'akimat'], screen: 'tasks' },
    // Limits are checked again in direction_update_settings.
    ruleSettings: [
      {
        key: 'carrier_deadline_hours',
        label: 'Срок перевозчику на вывоз',
        hint: 'Сколько часов есть после статуса «переполнено». Потом задание считается просроченным.',
        unit: 'ч',
        min: 1,
        max: 720,
        fallback: 24,
      },
      {
        key: 'status_stale_hours',
        label: 'Статус площадки устаревает через',
        hint: 'Если нового статуса нет дольше этого срока, площадка отмечается как «нет свежих данных».',
        unit: 'ч',
        min: 1,
        max: 720,
        fallback: 24,
      },
    ],
    telegramInvites: ['carrier', 'escalation'],
    mapEmptyText: 'Площадки появятся здесь после импорта списка.',
  },
  district_voice: {
    accountRoles: { government: 'akimat' },
    roles: [
      { id: 'operator', label: 'Оператор', label_kk: 'Оператор' },
      { id: 'service', label: 'Служба', label_kk: 'Қызмет' },
      { id: 'akimat', label: 'Акимат', label_kk: 'Әкімдік' },
    ],
    screens: [
      { id: 'map', label: 'Карта', label_kk: 'Карта', shortLabel_kk: 'Карта', ready: true },
      {
        id: 'appeals',
        label: 'Обращения',
        label_kk: 'Өтініштер',
        shortLabel_kk: 'Өтініш',
        ready: true,
        roles: ['operator', 'service', 'akimat'],
      },
      {
        id: 'topics',
        label: 'Темы и районы',
        label_kk: 'Тақырыптар мен аудандар',
        shortLabel_kk: 'Тақырып',
        shortLabel: 'Темы',
        ready: true,
      },
      {
        id: 'log',
        label: 'Журнал',
        label_kk: 'Журнал',
        shortLabel_kk: 'Журнал',
        ready: true,
        roles: ['operator', 'akimat'],
      },
      {
        id: 'settings',
        label: 'Настройки',
        label_kk: 'Баптаулар',
        shortLabel_kk: 'Баптау',
        shortLabel: 'Настр.',
        ready: true,
        roles: ['akimat'],
      },
    ],
    alerts: { roles: ['operator', 'service', 'akimat'], screen: 'topics' },
    // Limits are checked again in direction_update_settings.
    ruleSettings: [
      {
        key: 'systemic_min_reports',
        label: 'Обращений для системной проблемы',
        hint: 'Сколько обращений по одной теме рядом друг с другом создают проблему.',
        unit: 'шт.',
        min: 2,
        max: 100,
        fallback: 5,
      },
      {
        key: 'systemic_radius_m',
        label: 'Радиус',
        hint: 'На каком расстоянии обращения считаются одним местом.',
        unit: 'м',
        min: 50,
        max: 5000,
        fallback: 300,
      },
      {
        key: 'systemic_window_days',
        label: 'Период',
        hint: 'За сколько дней считаются обращения.',
        unit: 'дн.',
        min: 1,
        max: 365,
        fallback: 30,
      },
    ],
    telegramInvites: ['escalation'],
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

export function canSeeScreen(screen, roleId) {
  return !screen?.roles || screen.roles.includes(roleId);
}

export function canSeeAlerts(module, roleId) {
  return Boolean(module?.alerts?.roles.includes(roleId));
}
