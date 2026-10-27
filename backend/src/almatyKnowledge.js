/**
 * Almaty Knowledge Base — городская инфраструктура Алматы.
 *
 * Содержит:
 *  - 8 районов с ключевыми улицами и мкр.
 *  - Реальные отделы акимата и ГКП с зонами ответственности
 *  - SLA-матрица: тип × категория дороги × severity
 *  - Сезонные паттерны проблем
 *  - Определение района по адресу
 */

/* ------------------------------------------------------------------ */
/*  РАЙОНЫ                                                             */
/* ------------------------------------------------------------------ */

// Приблизительные центроиды районов Алматы (lat, lng).
// Используются как fallback, когда текстовый детектор не сработал.
export const DISTRICT_CENTROIDS = {
  alatau: { lat: 43.345, lng: 76.835 }, // северо-запад, Шанырак
  almaly: { lat: 43.2551, lng: 76.94 },
  auezov: { lat: 43.221, lng: 76.86 },
  bostandyk: { lat: 43.22, lng: 76.906 },
  zhetysu: { lat: 43.29, lng: 76.88 },
  medeu: { lat: 43.245, lng: 76.975 },
  nauryzbay: { lat: 43.205, lng: 76.77 }, // юго-запад, Калкаман
  turksib: { lat: 43.315, lng: 76.95 },
};

export const DISTRICTS = {
  alatau: {
    nameRu: 'Алатауский район',
    nameKz: 'Алатау ауданы',
    akim: 'Аппарат акима Алатауского района',
    phone: '+7 (727) 394-74-00',
    keywords: [
      'шанырак',
      'думан',
      'акбулак',
      'алгабас',
      'атырау',
      'кенесары',
      'горный гигант',
      'игілік',
      'сарыарка',
      'жулдыз',
      'баганашыл',
      'ул. саина',
      'саина',
      'пр. саина',
      'алтынкол',
    ],
  },
  almaly: {
    nameRu: 'Алмалинский район',
    nameKz: 'Алмалы ауданы',
    akim: 'Аппарат акима Алмалинского района',
    phone: '+7 (727) 273-59-43',
    keywords: [
      'алмалы',
      'пр. абая',
      'абая',
      'розыбакиева',
      'байзакова',
      'тимирязева',
      'кунаева',
      'пушкина',
      'фурманова',
      'гоголя',
      'жибек жолы',
      'панфилова',
      'наурызбай батыра',
      'макатаева',
      'казыбек би',
      'карасай батыра',
      'сейфуллина',
      'гагарина',
    ],
  },
  auezov: {
    nameRu: 'Ауэзовский район',
    nameKz: 'Әуезов ауданы',
    akim: 'Аппарат акима Ауэзовского района',
    phone: '+7 (727) 247-80-02',
    keywords: [
      'ауэзов',
      'пр. рыскулова',
      'рыскулова',
      'аксай',
      'момышулы',
      'мкр. аксай',
      'мкр. саялы',
      'мкр. тастак',
      'таугуль',
      'жандосова',
      'навои',
      'улугбека',
      'айтиева',
      'розыбакиева',
      'б. момышулы',
      'алтынсарина',
      'манаса',
    ],
  },
  bostandyk: {
    nameRu: 'Бостандыкский район',
    nameKz: 'Бостандық ауданы',
    akim: 'Аппарат акима Бостандыкского района',
    phone: '+7 (727) 267-44-00',
    keywords: [
      'бостандык',
      'пр. аль-фараби',
      'аль-фараби',
      'аль фараби',
      'пр. достык',
      'достык',
      'ул. тимирязева',
      'горный гигант',
      'мкр. орбита',
      'орбита',
      'коктем',
      'сейтфул',
      'сатпаева',
      'байтурсынова',
      'аль-фараби',
      'проспект достык',
      'ходжанова',
      'маркова',
      'карменова',
      'ул. снегина',
      'снегина',
    ],
  },
  zhetysu: {
    nameRu: 'Жетысуский район',
    nameKz: 'Жетісу ауданы',
    akim: 'Аппарат акима Жетысуского района',
    phone: '+7 (727) 292-27-29',
    keywords: [
      'жетысу',
      'мкр. жетысу',
      'жетысу-1',
      'жетысу-2',
      'жетысу-3',
      'кулагер',
      'турксибская',
      'майлина',
      'бекова',
      'жубанова',
      'восток',
      'мкр. восток',
      'восток-1',
      'восток-2',
    ],
  },
  medeu: {
    nameRu: 'Медеуский район',
    nameKz: 'Медеу ауданы',
    akim: 'Аппарат акима Медеуского района',
    phone: '+7 (727) 291-34-14',
    keywords: [
      'медеу',
      'пр. достык',
      'достык',
      'горная',
      'аль-фараби верхний',
      'коктобе',
      'коктюбе',
      'карагайлы',
      'шымбулак',
      'иле',
      'хаджи мукана',
      'мира',
      'заречная',
      'фрунзе',
      'дулатова',
      'мкр. самал',
      'самал',
      'самал-1',
      'самал-2',
      'самал-3',
      'эркегали',
      'советская',
      'ул. горная',
      'тулебаева',
    ],
  },
  nauryzbay: {
    nameRu: 'Наурызбайский район',
    nameKz: 'Наурызбай ауданы',
    akim: 'Аппарат акима Наурызбайского района',
    phone: '+7 (727) 394-76-00',
    keywords: [
      'наурызбай',
      'калкаман',
      'карасу',
      'дарынды',
      'улан',
      'мкр. калкаман',
      'мкр. карасу',
      'карасу-1',
      'карасу-2',
      'карасу-3',
      'карасу-4',
      'кокжайлау',
      'нурлытау',
      'кок жайлау',
    ],
  },
  turksib: {
    nameRu: 'Турксибский район',
    nameKz: 'Түрксіб ауданы',
    akim: 'Аппарат акима Турксибского района',
    phone: '+7 (727) 292-17-78',
    keywords: [
      'турксиб',
      'пр. суюнбая',
      'суюнбая',
      'мкр. алтай',
      'алтай',
      'алтай-1',
      'алтай-2',
      'алтай-3',
      'жулдыз',
      'мкр. жулдыз',
      'северное кольцо',
      'кима',
      'ул. кима',
      'запольная',
      'дальняя',
      'промышленная',
      'береговая',
      'чуйская',
    ],
  },
};

/* ------------------------------------------------------------------ */
/*  КАТЕГОРИИ УЛИЦ                                                      */
/* ------------------------------------------------------------------ */

// Магистральные (A) — городские артерии, ответственность УГМ центр
export const STREETS_A = [
  'аль-фараби',
  'аль фараби',
  'достык',
  'абая',
  'рыскулова',
  'суюнбая',
  'саина',
  'сейфуллина',
  'навои',
  'момышулы',
  'тимирязева',
  'гагарина',
  'байзакова',
  'розыбакиева',
  'жандосова',
  'манаса',
  'алтынсарина',
  'северное кольцо',
];

// Городские (B) — районные артерии
export const STREETS_B = [
  'абая',
  'панфилова',
  'кунаева',
  'фурманова',
  'гоголя',
  'пушкина',
  'макатаева',
  'жибек жолы',
  'карасай батыра',
  'наурызбай батыра',
  'казыбек би',
  'байтурсынова',
  'сатпаева',
  'снегина',
  'горная',
  'иле',
  'майлина',
  'дулатова',
  'советская',
  'тулебаева',
  'хаджи мукана',
  'мира',
];

/* ------------------------------------------------------------------ */
/*  ОТДЕЛЫ АКИМАТА И ГКП                                               */
/* ------------------------------------------------------------------ */

export const DEPARTMENTS = {
  ugm: {
    name: 'Управление городской мобильности (УГМ)',
    shortName: 'УГМ',
    head: 'Руководитель УГМ г. Алматы',
    phone: '+7 (727) 272-12-00',
    types: ['road', 'parking'],
    description: 'Дороги, тротуары, парковки, дорожные знаки, светофоры',
  },
  almatydortrans: {
    name: 'ГКП "Алматыдортранс"',
    shortName: 'Алматыдортранс',
    head: 'Директор ГКП "Алматыдортранс"',
    phone: '+7 (727) 291-47-02',
    types: ['road'],
    description: 'Ямочный ремонт, асфальтирование, содержание дорог',
  },
  gorsvет: {
    name: 'ГКП "Алматыгорсвет"',
    shortName: 'Горсвет',
    head: 'Директор ГКП "Алматыгорсвет"',
    phone: '+7 (727) 247-62-50',
    types: ['lighting'],
    description: 'Уличное освещение, фонари, опоры, кабельные сети',
  },
  jasyl: {
    name: 'ГКП "Жасыл Алматы"',
    shortName: 'Жасыл Алматы',
    head: 'Директор ГКП "Жасыл Алматы"',
    phone: '+7 (727) 244-67-21',
    types: ['greenery'],
    description: 'Озеленение, газоны, деревья, парки, клумбы',
  },
  tazalyk: {
    name: 'ГКП "Тазалык"',
    shortName: 'Тазалык',
    head: 'Директор ГКП "Тазалык"',
    phone: '+7 (727) 291-27-04',
    types: ['waste'],
    description: 'Вывоз мусора, уборка территорий, контейнерные площадки',
  },
  almatySu: {
    name: 'АО "Алматы Су"',
    shortName: 'Алматы Су',
    head: 'Председатель правления АО "Алматы Су"',
    phone: '+7 (727) 247-00-00',
    types: ['utilities'],
    description: 'Водопровод, канализация, аварийные прорывы воды',
  },
  kazteploenergo: {
    name: 'АО "КазТеплоЭнерго"',
    shortName: 'КазТеплоЭнерго',
    head: 'Директор по Алматы',
    phone: '+7 (727) 294-80-00',
    types: ['utilities'],
    description: 'Теплоснабжение, теплотрассы, аварии тепла',
  },
  uzhkh: {
    name: 'Управление ЖКХ акимата Алматы',
    shortName: 'УЖиКХ',
    head: 'Руководитель Управления ЖКХ',
    phone: '+7 (727) 272-45-71',
    types: ['utilities', 'waste', 'vandal'],
    description: 'Координация ЖКХ, жилой фонд, дворовые территории',
  },
  traffic_police: {
    name: 'ДП г. Алматы — Дорожная полиция',
    shortName: 'Дорожная полиция',
    head: 'Начальник УДП ДП г. Алматы',
    phone: '102',
    types: ['parking', 'vandal'],
    description: 'Нарушения ПДД, незаконная парковка, происшествия',
  },
};

/* ------------------------------------------------------------------ */
/*  SLA-МАТРИЦА                                                        */
/* ------------------------------------------------------------------ */
/*
 * Ключ: `${type}_${streetCategory}_${severity}`
 * streetCategory: 'A' | 'B' | 'local' | 'any'
 * Значения — текст SLA для отображения и часы для сортировки.
 */

export const SLA_MATRIX = {
  // ---- ДОРОГИ ----
  road_A_critical: { text: 'Реакция 2 часа, аварийная бригада в текущую смену', hours: 2 },
  road_A_high: { text: 'Назначение и запуск работ до конца суток (24ч)', hours: 24 },
  road_A_medium: { text: 'Ямочный ремонт в течение 3 рабочих дней', hours: 72 },
  road_A_low: { text: 'Плановый ремонт в горизонте 7 дней', hours: 168 },
  road_B_critical: { text: 'Реакция 4 часа, временное ограждение + бригада', hours: 4 },
  road_B_high: { text: 'Назначение исполнителя в течение 48 часов', hours: 48 },
  road_B_medium: { text: 'Ямочный ремонт в течение 5 рабочих дней', hours: 120 },
  road_B_low: { text: 'Плановый ремонт в горизонте 14 дней', hours: 336 },
  road_local_critical: { text: 'Реакция 6 часов, временное ограждение', hours: 6 },
  road_local_high: { text: 'Исполнитель и срок подтверждены в течение 72 часов', hours: 72 },
  road_local_medium: { text: 'Плановый ремонт в горизонте 7-10 дней', hours: 240 },
  road_local_low: { text: 'Плановый ремонт в горизонте 14-21 дня', hours: 504 },

  // ---- ОСВЕЩЕНИЕ ----
  lighting_any_critical: { text: 'Выезд диспетчера в течение 2 часов', hours: 2 },
  lighting_any_high: { text: 'Ремонт или замена в течение 24 часов', hours: 24 },
  lighting_any_medium: { text: 'Устранение в течение 3-5 рабочих дней', hours: 120 },
  lighting_any_low: { text: 'Плановое техобслуживание в горизонте 14 дней', hours: 336 },

  // ---- КОММУНАЛЬНЫЕ ----
  utilities_any_critical: { text: 'Аварийная бригада выезжает немедленно (≤1 час)', hours: 1 },
  utilities_any_high: { text: 'Реакция аварийной службы в течение 4 часов', hours: 4 },
  utilities_any_medium: { text: 'Диагностика и ремонт в течение 48 часов', hours: 48 },
  utilities_any_low: { text: 'Плановое устранение в горизонте 5 рабочих дней', hours: 120 },

  // ---- МУСОР ----
  waste_any_critical: { text: 'Уборка территории в течение 4 часов', hours: 4 },
  waste_any_high: { text: 'Вывоз мусора до конца текущего рабочего дня', hours: 24 },
  waste_any_medium: { text: 'Уборка в течение 48 часов', hours: 48 },
  waste_any_low: { text: 'Плановая уборка в горизонте 5 дней', hours: 120 },

  // ---- ОЗЕЛЕНЕНИЕ ----
  greenery_any_critical: { text: 'Аварийная бригада (упавшее дерево) в течение 2 часов', hours: 2 },
  greenery_any_high: { text: 'Устранение опасного объекта в течение 24 часов', hours: 24 },
  greenery_any_medium: { text: 'Благоустройство в горизонте 5-7 рабочих дней', hours: 168 },
  greenery_any_low: { text: 'Плановое озеленение в горизонте 14 дней', hours: 336 },

  // ---- ПАРКОВКА ----
  parking_any_critical: { text: 'Патруль дорожной полиции в течение 1 часа', hours: 1 },
  parking_any_high: { text: 'Реакция в течение 4 часов', hours: 4 },
  parking_any_medium: { text: 'Проверка в течение 24 часов', hours: 24 },
  parking_any_low: { text: 'Рассмотрение в горизонте 3 дней', hours: 72 },

  // ---- ВАНДАЛИЗМ ----
  vandal_any_critical: { text: 'Оперативная группа в течение 2 часов', hours: 2 },
  vandal_any_high: { text: 'Устранение последствий в течение 24 часов', hours: 24 },
  vandal_any_medium: { text: 'Восстановление в горизонте 5 рабочих дней', hours: 120 },
  vandal_any_low: { text: 'Плановое восстановление в горизонте 14 дней', hours: 336 },
};

/* ------------------------------------------------------------------ */
/*  СЕЗОННЫЕ ПАТТЕРНЫ                                                  */
/* ------------------------------------------------------------------ */

const SEASONAL_PATTERNS = {
  // Январь-Февраль: гололёд, снег, заносы
  1: {
    topTypes: ['road', 'utilities', 'lighting'],
    context:
      'Зима: гололёд, снежные заносы, прорывы теплотрасс и водопроводов от морозов. Повышенный риск для пешеходов.',
    severityBoost: { utilities: 1, road: 1 },
  },
  2: {
    topTypes: ['road', 'utilities', 'lighting'],
    context: 'Конец зимы: максимальная нагрузка на теплосети, накопленный снег на дорогах.',
    severityBoost: { utilities: 1 },
  },
  // Март-Апрель: таяние, ямы, паводки
  3: {
    topTypes: ['road', 'utilities', 'greenery'],
    context:
      'Ранняя весна: таяние снега обнажает ямы, риск затопления ливнёвок. Пик обращений по дорогам.',
    severityBoost: { road: 1 },
  },
  4: {
    topTypes: ['road', 'greenery', 'waste'],
    context:
      'Апрель — сезон ям: асфальт разрушен после зимы. Массовые обращения по дорогам и благоустройству.',
    severityBoost: { road: 1 },
  },
  // Май-Июнь: субботники, озеленение
  5: {
    topTypes: ['greenery', 'waste', 'road'],
    context:
      'Начало летнего сезона: субботники, восстановление газонов, активные работы по благоустройству.',
    severityBoost: {},
  },
  6: {
    topTypes: ['greenery', 'road', 'waste'],
    context: 'Лето: ливни могут вызывать засоры ливнёвок. Активный сезон ремонта дорог.',
    severityBoost: {},
  },
  // Июль-Август: жара, ливнёвки
  7: {
    topTypes: ['utilities', 'road', 'greenery'],
    context: 'Жаркое лето: засоры ливневой канализации во время ливней. Провалы асфальта от жары.',
    severityBoost: { utilities: 1 },
  },
  8: {
    topTypes: ['utilities', 'road', 'waste'],
    context: 'Август: подготовка к отопительному сезону — плановые работы на теплосетях.',
    severityBoost: {},
  },
  // Сентябрь-Октябрь: подготовка к зиме
  9: {
    topTypes: ['utilities', 'road', 'lighting'],
    context:
      'Осень: старт отопительного сезона, аварии на теплосетях при первом пуске. Ямочный ремонт до заморозков.',
    severityBoost: { utilities: 1, road: 1 },
  },
  10: {
    topTypes: ['lighting', 'utilities', 'road'],
    context:
      'Октябрь: уменьшение светового дня — больше обращений по освещению. Подготовка к зиме.',
    severityBoost: { lighting: 1 },
  },
  // Ноябрь-Декабрь: первые морозы
  11: {
    topTypes: ['utilities', 'lighting', 'road'],
    context:
      'Ранняя зима: первые прорывы теплотрасс, гололёд на дорогах. Начало зимнего содержания дорог.',
    severityBoost: { utilities: 1 },
  },
  12: {
    topTypes: ['utilities', 'road', 'lighting'],
    context: 'Зима: морозы усиливают нагрузку на инфраструктуру. Риск аварий на теплосети.',
    severityBoost: { utilities: 1 },
  },
};

/* ------------------------------------------------------------------ */
/*  ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ                                            */
/* ------------------------------------------------------------------ */

/**
 * Определить район Алматы по строке адреса.
 * @param {string} address
 * @returns {{ districtKey: string, district: object } | null}
 */
export function detectDistrict(address) {
  if (!address) return null;
  const lower = address.toLowerCase();
  for (const [key, district] of Object.entries(DISTRICTS)) {
    for (const kw of district.keywords) {
      if (lower.includes(kw)) {
        return { districtKey: key, district };
      }
    }
  }
  return null;
}

/**
 * Определить район по координатам (ближайший центроид).
 * Работает только в пределах Алматы (≈ 43.1-43.4 / 76.7-77.1).
 * @param {number} lat
 * @param {number} lng
 * @returns {{ districtKey: string, district: object } | null}
 */
export function detectDistrictByCoords(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (lat < 43.05 || lat > 43.5 || lng < 76.6 || lng > 77.2) return null;

  let bestKey = null;
  let bestDist = Infinity;
  for (const [key, c] of Object.entries(DISTRICT_CENTROIDS)) {
    const dLat = (c.lat - lat) * 111320;
    const dLng = (c.lng - lng) * 111320 * Math.cos((lat * Math.PI) / 180);
    const dist = Math.sqrt(dLat * dLat + dLng * dLng);
    if (dist < bestDist) {
      bestDist = dist;
      bestKey = key;
    }
  }
  if (!bestKey) return null;
  return { districtKey: bestKey, district: DISTRICTS[bestKey] };
}

/**
 * Определить категорию улицы по адресу.
 * @param {string} address
 * @returns {'A' | 'B' | 'local'}
 */
export function detectStreetCategory(address) {
  if (!address) return 'local';
  const lower = address.toLowerCase();
  for (const street of STREETS_A) {
    if (lower.includes(street)) return 'A';
  }
  for (const street of STREETS_B) {
    if (lower.includes(street)) return 'B';
  }
  return 'local';
}

/**
 * Получить SLA по типу, категории улицы и severity.
 * @param {string} type
 * @param {'A'|'B'|'local'} streetCategory
 * @param {string} severity
 * @returns {{ text: string, hours: number }}
 */
export function getSLA(type, streetCategory, severity) {
  const key = `${type}_${streetCategory}_${severity}`;
  if (SLA_MATRIX[key]) return SLA_MATRIX[key];

  // fallback: any category
  const anyKey = `${type}_any_${severity}`;
  if (SLA_MATRIX[anyKey]) return SLA_MATRIX[anyKey];

  // ultimate fallback
  return { text: 'Подтвердить исполнителя и срок в горизонте 72 часов', hours: 72 };
}

/**
 * Получить ответственные отделы для типа проблемы.
 * @param {string} type
 * @returns {object[]} список отделов
 */
export function getDepartmentsForType(type) {
  return Object.values(DEPARTMENTS).filter((d) => d.types.includes(type));
}

/**
 * Получить основной отдел-исполнитель.
 * @param {string} type
 * @param {string} severity
 * @returns {{ name: string, shortName: string, phone: string }}
 */
export function getPrimaryDepartment(type, severity) {
  const depts = getDepartmentsForType(type);
  if (depts.length === 0) return DEPARTMENTS.uzhkh;

  // Для аварийных коммунальных — всегда Алматы Су или КазТеплоЭнерго
  if (type === 'utilities' && severity === 'critical') {
    // Оба варианта, коротко
    return DEPARTMENTS.almatySu;
  }
  return depts[0];
}

/**
 * Получить сезонный контекст для текущего месяца.
 * @param {Date} [date]
 * @returns {{ topTypes: string[], context: string, severityBoost: object }}
 */
export function getSeasonalContext(date) {
  const month = (date || new Date()).getMonth() + 1;
  return SEASONAL_PATTERNS[month] || SEASONAL_PATTERNS[4];
}

/**
 * Собрать полный контекст для маршрутизации кейса.
 * Возвращает структурированный объект, который stepRoute использует напрямую.
 *
 * @param {{ type: string, severity: string, address: string, reporterRole: string }} params
 * @returns {object}
 */
export function buildRoutingContext({ type, severity, address, reporterRole, lat, lng }) {
  const districtResult = detectDistrict(address) || detectDistrictByCoords(lat, lng);
  const streetCategory = detectStreetCategory(address);
  const sla = getSLA(type, streetCategory, severity);
  const primaryDept = getPrimaryDepartment(type, severity);
  const seasonal = getSeasonalContext();

  const isSeasonallyHot = seasonal.topTypes.includes(type);
  const severityBoost = seasonal.severityBoost[type] || 0;

  // Маршрут: business если reporter === business, иначе по типу
  let route = 'government';
  if (reporterRole === 'business') {
    route = 'shared';
  } else if (['waste', 'parking', 'vandal'].includes(type)) {
    route = 'shared';
  }

  const districtName = districtResult?.district?.nameRu || 'район уточняется';
  const districtAkim = districtResult?.district?.akim || 'Аппарат акима района';
  const districtPhone = districtResult?.district?.phone || '';

  const streetCategoryLabel =
    streetCategory === 'A'
      ? 'магистральная (категория А)'
      : streetCategory === 'B'
        ? 'городская (категория Б)'
        : 'местная/дворовая';

  return {
    route,
    district: districtName,
    districtAkim,
    districtPhone,
    streetCategory,
    streetCategoryLabel,
    primaryDepartment: primaryDept.name,
    primaryDepartmentShort: primaryDept.shortName,
    primaryDepartmentPhone: primaryDept.phone,
    slaText: sla.text,
    slaHours: sla.hours,
    seasonalContext: seasonal.context,
    isSeasonallyHot,
    severityBoostApplied: severityBoost > 0,
    reasoning: buildRoutingReasoning({
      type,
      severity,
      streetCategoryLabel,
      districtName,
      primaryDept,
      sla,
      isSeasonallyHot,
      seasonal,
    }),
  };
}

function buildRoutingReasoning({
  type,
  severity,
  streetCategoryLabel,
  districtName,
  primaryDept,
  sla,
  isSeasonallyHot,
  seasonal,
}) {
  const typeLabels = {
    road: 'дорожный дефект',
    lighting: 'проблема освещения',
    waste: 'санитарная проблема',
    greenery: 'проблема благоустройства',
    utilities: 'коммунальная авария',
    parking: 'нарушение парковки',
    vandal: 'вандализм',
    other: 'городская проблема',
  };

  let reason = `${typeLabels[type] || 'проблема'} на ${streetCategoryLabel} улице в ${districtName}. `;
  reason += `Ответственный исполнитель: ${primaryDept.name} (${primaryDept.phone}). `;
  reason += `SLA: ${sla.text}.`;
  if (isSeasonallyHot) {
    reason += ` Сезонный контекст: ${seasonal.context}`;
  }
  return reason;
}

/**
 * Текстовый блок для инжекции в LLM промпт (classify/route).
 * @param {{ type: string, severity: string, address: string, reporterRole: string }} params
 */
export function buildKBPromptBlock({ type, severity, address, reporterRole }) {
  const ctx = buildRoutingContext({ type, severity, address, reporterRole });

  return `
\n--- База знаний акимата Алматы ---
Район: ${ctx.district}
Категория улицы: ${ctx.streetCategoryLabel}
Ответственный отдел: ${ctx.primaryDepartment} (тел. ${ctx.primaryDepartmentPhone})
Исполняющий аким: ${ctx.districtAkim}
SLA по нормативу: ${ctx.slaText}
Рекомендуемый маршрут: ${ctx.route}
Сезонный контекст: ${ctx.seasonalContext}
${ctx.isSeasonallyHot ? '⚠️ Сезонно повышенная вероятность данного типа проблемы.' : ''}
--- Конец базы знаний ---`;
}
