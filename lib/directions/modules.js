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
    roles: [
      { id: 'resident', label: 'Житель', label_kk: 'Тұрғын' },
      { id: 'inspector', label: 'Инспектор', label_kk: 'Инспектор' },
      { id: 'carrier', label: 'Перевозчик', label_kk: 'Тасымалдаушы' },
      { id: 'akimat', label: 'Акимат', label_kk: 'Әкімдік' },
      { id: 'leader', label: 'Руководство', label_kk: 'Басшылық' },
    ],
    screens: [
      {
        id: 'map',
        order: 3,
        label: 'Карта',
        label_kk: 'Карта',
        shortLabel_kk: 'Карта',
        ready: true,
      },
      {
        id: 'today',
        order: 1,
        label: 'Контроль',
        label_kk: 'Бақылау',
        shortLabel_kk: 'Бақылау',
        ready: true,
        roles: ['inspector', 'akimat', 'leader'],
      },
      {
        id: 'tasks',
        order: 2,
        label: 'Задания',
        label_kk: 'Тапсырмалар',
        shortLabel_kk: 'Тапсырма',
        ready: true,
        roles: ['inspector', 'carrier', 'akimat'],
      },
      {
        id: 'sites',
        order: 4,
        label: 'Площадки',
        label_kk: 'Алаңдар',
        shortLabel_kk: 'Алаңдар',
        ready: true,
        roles: ['inspector'],
      },
      {
        id: 'summary',
        order: 4,
        label: 'Обзор',
        label_kk: 'Шолу',
        shortLabel_kk: 'Шолу',
        ready: true,
        roles: ['akimat', 'leader'],
      },
      // The leadership's screen for a wall or a meeting: figures, map, what burns now.
      // In the lower group, so the main menu stays at four places on a phone.
      {
        id: 'situation',
        // After the main screens (1-4), before the journal and settings (5).
        order: 4.5,
        label: 'Ситуационный центр',
        label_kk: 'Жағдай орталығы',
        shortLabel: 'Ситуация',
        shortLabel_kk: 'Жағдай',
        ready: true,
        secondary: true,
        roles: ['akimat', 'leader'],
      },
      {
        id: 'log',
        label: 'Журнал',
        label_kk: 'Журнал',
        shortLabel_kk: 'Журнал',
        ready: true,
        secondary: true,
        roles: ['inspector', 'akimat', 'leader'],
      },
      {
        id: 'settings',
        label: 'Настройки',
        label_kk: 'Баптаулар',
        shortLabel_kk: 'Баптау',
        shortLabel: 'Настр.',
        ready: true,
        secondary: true,
        roles: ['inspector', 'akimat'],
      },
    ],
    // Where a role starts, when the address doesn't name a screen.
    homeScreens: { inspector: 'today', akimat: 'today', carrier: 'tasks', leader: 'summary' },
    // Who sees the overdue count in the header, and where it leads.
    alerts: { roles: ['inspector', 'carrier', 'akimat'], screen: 'tasks' },
    telegramInvites: ['carrier'],
    // Limits are checked again in direction_update_settings.
    ruleSettings: [
      {
        key: 'reminder_hours',
        label: 'Напоминание перевозчику до срока',
        label_kk: 'Мерзімге дейін тасымалдаушыға еске салу',
        hint: 'За сколько часов до срока прислать напоминание в Telegram.',
        hint_kk: 'Мерзімге неше сағат қалғанда Telegram-ға еске салу жіберу.',
        unit: 'ч',
        unit_kk: 'сағ',
        min: 1,
        max: 72,
        fallback: 3,
      },
      {
        key: 'repeat_overflow_count',
        label: 'Переполнений для рекомендации',
        label_kk: 'Ұсынысқа қажет толып кетулер',
        hint: 'Сколько переполнений за 30 дней отмечают площадку как требующую вывоза чаще или больше контейнеров.',
        hint_kk:
          '30 күнде неше рет толып кетсе, алаңға жиірек әкету немесе көбірек контейнер қажет деп белгіленеді.',
        unit: 'раз',
        unit_kk: 'рет',
        min: 2,
        max: 100,
        fallback: 5,
      },
      {
        key: 'carrier_deadline_hours',
        label: 'Срок перевозчику на вывоз',
        label_kk: 'Тасымалдаушының әкету мерзімі',
        hint: 'Сколько часов есть после статуса «переполнено». Потом задание считается просроченным.',
        hint_kk:
          'Алаң «толып кеткен» деп белгіленгеннен кейін неше сағат бар. Содан кейін тапсырма мерзімі өткен болып саналады.',
        unit: 'ч',
        unit_kk: 'сағ',
        min: 1,
        max: 720,
        fallback: 24,
      },
      {
        key: 'status_stale_hours',
        label: 'Статус площадки устаревает через',
        label_kk: 'Алаң жағдайының ескіру мерзімі',
        hint: 'Если нового статуса нет дольше этого срока, площадка отмечается как «нет свежих данных».',
        hint_kk:
          'Жаңа жағдай осы мерзімнен ұзақ болмаса, алаң «жаңа деректер жоқ» деп белгіленеді.',
        unit: 'ч',
        unit_kk: 'сағ',
        min: 1,
        max: 720,
        fallback: 24,
      },
    ],
    mapEmptyText: 'Площадки появятся здесь после импорта списка.',
  },
  district_voice: {
    roles: [
      { id: 'operator', label: 'Оператор', label_kk: 'Оператор' },
      { id: 'service', label: 'Служба', label_kk: 'Қызмет' },
      { id: 'akimat', label: 'Акимат', label_kk: 'Әкімдік' },
      { id: 'leader', label: 'Руководство', label_kk: 'Басшылық' },
    ],
    screens: [
      {
        id: 'map',
        order: 3,
        label: 'Карта',
        label_kk: 'Карта',
        shortLabel_kk: 'Карта',
        ready: true,
      },
      // Residents' own screens on the public site: the feed and the appeal form.
      {
        id: 'feed',
        label: 'Лента',
        label_kk: 'Лента',
        shortLabel_kk: 'Лента',
        ready: true,
        roles: ['resident'],
      },
      {
        id: 'report',
        label: 'Подать обращение',
        label_kk: 'Өтініш беру',
        shortLabel: 'Обращение',
        shortLabel_kk: 'Өтініш',
        ready: true,
        roles: ['resident'],
      },
      {
        id: 'today',
        order: 1,
        label: 'Контроль',
        label_kk: 'Бақылау',
        shortLabel_kk: 'Бақылау',
        ready: true,
        roles: ['service', 'akimat', 'leader'],
      },
      {
        id: 'dashboard',
        order: 4,
        label: 'Обзор',
        label_kk: 'Шолу',
        shortLabel_kk: 'Шолу',
        ready: true,
        roles: ['akimat', 'leader'],
      },
      {
        id: 'appeals',
        order: 1,
        label: 'Обращения',
        label_kk: 'Өтініштер',
        shortLabel_kk: 'Өтініш',
        ready: true,
        roles: ['operator'],
      },
      {
        id: 'topics',
        order: 2,
        label: 'Проблемы',
        label_kk: 'Мәселелер',
        shortLabel_kk: 'Мәселе',
        ready: true,
        roles: ['operator', 'service', 'akimat'],
      },
      // The leadership's screen for a wall or a meeting: figures, map, what burns now.
      // In the lower group, so the main menu stays at four places on a phone.
      {
        id: 'situation',
        // After the main screens (1-4), before the journal and settings (5).
        order: 4.5,
        label: 'Ситуационный центр',
        label_kk: 'Жағдай орталығы',
        shortLabel: 'Ситуация',
        shortLabel_kk: 'Жағдай',
        ready: true,
        secondary: true,
        roles: ['akimat', 'leader'],
      },
      {
        id: 'log',
        label: 'Журнал',
        label_kk: 'Журнал',
        shortLabel_kk: 'Журнал',
        ready: true,
        secondary: true,
        roles: ['akimat', 'leader'],
      },
      {
        id: 'settings',
        label: 'Настройки',
        label_kk: 'Баптаулар',
        shortLabel_kk: 'Баптау',
        shortLabel: 'Настр.',
        ready: true,
        secondary: true,
        roles: ['akimat'],
      },
    ],
    homeScreens: { operator: 'appeals', service: 'today', akimat: 'today', leader: 'dashboard' },
    alerts: { roles: ['operator', 'service', 'akimat'], screen: 'topics' },
    // Where each role checks suggested topics: the menu shows how many wait there.
    topicReview: { operator: 'appeals', akimat: 'today' },
    // Limits are checked again in direction_update_settings.
    ruleSettings: [
      {
        key: 'systemic_min_reports',
        label: 'Обращений для системной проблемы',
        label_kk: 'Жүйелі мәселеге қажет өтініштер',
        hint: 'Сколько обращений по одной теме рядом друг с другом создают проблему.',
        hint_kk: 'Қатар орналасқан бір тақырыптағы қанша өтініш мәселе құрайды.',
        unit: 'шт.',
        unit_kk: 'дана',
        min: 2,
        max: 100,
        fallback: 5,
      },
      {
        key: 'systemic_radius_m',
        label: 'Радиус',
        label_kk: 'Радиус',
        hint: 'На каком расстоянии обращения считаются одним местом.',
        hint_kk: 'Қандай қашықтықтағы өтініштер бір орын болып саналады.',
        unit: 'м',
        unit_kk: 'м',
        min: 50,
        max: 5000,
        fallback: 300,
      },
      {
        key: 'systemic_window_days',
        label: 'Период',
        label_kk: 'Кезең',
        hint: 'За сколько дней считаются обращения.',
        hint_kk: 'Өтініштер неше күн ішінде есептеледі.',
        unit: 'дн.',
        unit_kk: 'күн',
        min: 1,
        max: 365,
        fallback: 30,
      },
    ],
    telegramInvites: [],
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
