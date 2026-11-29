/**
 * The demo story of both pilots, counted back from one moment ("now").
 * Pure: no database, no clock, no randomness from outside. The same `now`
 * always gives the same timeline, so a repeated refresh writes the same story.
 * Everything here is invented: addresses, texts and history.
 *
 * Қонаев (waste-konaev): 50 sites S-0001..S-0050; every site has a mark from
 * the last 12 hours; four overflow now (their tasks come from the real
 * overflow rule: one overdue, two close to the deadline, one fresh); one task
 * waits for an employee; six were closed today with a photo «после»; a month
 * of closed tasks behind them.
 *
 * Абай (voice-abai): appeals over 60 days, both of the last two weeks full;
 * five systemic problems: three resolved in 2–9 days with a photo «после»,
 * one overdue, one in work on time.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEED = 20261129;

/** Same numbers on every run. */
export function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ Waste sites ------------------------------ */

export const STREETS = [
  'Абая',
  'Жамбыла',
  'Сейфуллина',
  'Мектеп',
  'Орталық',
  'Достық',
  'Бірлік',
  'Жастар',
  'Гагарина',
  'Тәуелсіздік',
];

// Inside Shengeldy village, read off the map.
const SITE_AREA = { lat: [43.9815, 43.9885], lng: [77.453, 77.47] };
const SITE_JITTER_DEGREES = 0.0005;
const LOCAL_UTC_OFFSET_HOURS = 5;
const SITE_COLUMNS = 10;
const SITE_ROWS = 5;
export const SITE_COUNT = SITE_COLUMNS * SITE_ROWS;
const HISTORY_DAYS = 28;
// The carrier's deadline, as in directions.settings.carrier_deadline_hours.
const DEADLINE = 24 * HOUR;

// More overflows after the weekend and before it, so the weekday chart has a story.
const WEEKDAY_WEIGHT = { 0: 0.6, 1: 1.7, 2: 0.9, 3: 0.8, 4: 0.9, 5: 1.4, 6: 0.7 };

export const siteCode = (index) => `S-${String(index + 1).padStart(4, '0')}`;

/**
 * The live scenarios, on the last six sites so they stand apart from the
 * history. Hours are counted back from now. `reports`: overflow marks by
 * residents through the real rule (the first one creates the task).
 */
const WASTE_SCENARIOS = [
  { siteIndex: 44, reports: [27, 1.5], state: 'open' }, // overdue by 3 h
  { siteIndex: 45, reports: [21, 4], state: 'open' }, // 3 h left
  { siteIndex: 46, reports: [19.5, 6], state: 'open' }, // 4.5 h left
  { siteIndex: 47, reports: [2], state: 'open' }, // fresh
  { siteIndex: 48, reports: [9], state: 'needs_review', photoAgo: 1 },
];
// Closed today: one scenario site plus five from the history sites.
const CLOSED_TODAY_SITE = 49;
const CLOSED_TODAY_MORE = 5;

function buildSites(between) {
  const latStep = (SITE_AREA.lat[1] - SITE_AREA.lat[0]) / (SITE_ROWS - 1);
  const lngStep = (SITE_AREA.lng[1] - SITE_AREA.lng[0]) / (SITE_COLUMNS - 1);
  return Array.from({ length: SITE_COUNT }, (_, index) => ({
    code: siteCode(index),
    address: `Шенгельды, ул. ${STREETS[index % STREETS.length]}, ${index + 1}`,
    lat:
      SITE_AREA.lat[0] +
      Math.floor(index / SITE_COLUMNS) * latStep +
      between(-SITE_JITTER_DEGREES, SITE_JITTER_DEGREES),
    lng:
      SITE_AREA.lng[0] +
      (index % SITE_COLUMNS) * lngStep +
      between(-SITE_JITTER_DEGREES, SITE_JITTER_DEGREES),
    container_count: Math.floor(between(1, 6)),
  }));
}

/** One finished task: overflow, photo «после», an employee confirms. */
function doneTask({ key, siteIndex, createdAt, photoAt, closedAt, repeats, photoCheck }) {
  const code = siteCode(siteIndex);
  const late = photoAt > createdAt + DEADLINE;
  const events = [
    {
      at: createdAt,
      rule: 'overflow_creates_task',
      summary: `Площадка ${code} переполнена: создано задание перевозчику`,
      automatic: true,
    },
    {
      at: photoAt,
      rule: 'employee_confirms_close',
      summary: `Площадка ${code}: фото «после» получено, задание передано сотруднику`,
      automatic: true,
    },
    {
      at: closedAt,
      rule: 'manual_review',
      summary: `Площадка ${code}: сотрудник подтвердил вывоз`,
      automatic: false,
    },
  ];
  if (late) {
    events.push({
      at: createdAt + DEADLINE,
      rule: 'task_overdue_escalates',
      summary: `Площадка ${code}: срок вывоза прошёл, эскалация в акимат`,
      automatic: true,
    });
  }
  return {
    key,
    siteIndex,
    via: 'history',
    status: 'done',
    before_photo: 'overflow',
    after_photo: 'clean',
    report_count: repeats + 1,
    photo_check: photoCheck,
    created_at: createdAt,
    due_at: createdAt + DEADLINE,
    after_photo_at: photoAt,
    closed_at: closedAt,
    escalated_at: late ? createdAt + DEADLINE : null,
    events,
  };
}

function buildWaste(now, random, between, pick) {
  const sites = buildSites(between);
  const tasks = [];
  const reports = [];
  const busyUntil = new Array(SITE_COUNT).fill(0);
  const historySites = SITE_COUNT - WASTE_SCENARIOS.length - 1;

  const overflowMarks = (siteIndex, createdAt, repeats) => {
    for (let n = 0; n <= repeats; n += 1) {
      reports.push({
        siteIndex,
        status: 'overflowing',
        reporter_role: n === 0 ? pick(['resident', 'resident', 'inspector']) : 'resident',
        photo: 'overflow',
        created_at: createdAt + n * between(1, 3) * HOUR,
      });
    }
  };
  const cleanMark = (siteIndex, at, role = 'inspector') =>
    reports.push({
      siteIndex,
      status: 'clean',
      reporter_role: role,
      photo: 'clean',
      created_at: at,
    });

  // A month of history. A few sites overflow far more often: those top the summary.
  for (let siteIndex = 0; siteIndex < historySites; siteIndex += 1) {
    const rate = siteIndex % 7 === 0 ? 0.34 : 0.06;
    for (let daysAgo = HISTORY_DAYS; daysAgo >= 3; daysAgo -= 1) {
      const dayStart = now - daysAgo * DAY;
      const createdAt = dayStart + between(1, 6) * HOUR;
      const weekday = new Date(createdAt + LOCAL_UTC_OFFSET_HOURS * HOUR).getUTCDay();
      if (dayStart < busyUntil[siteIndex] || random() > rate * WEEKDAY_WEIGHT[weekday]) continue;

      const reactionHours = random() < 0.1 ? between(25, 34) : between(5, 23);
      const photoAt = createdAt + reactionHours * HOUR;
      const closedAt = photoAt + between(0.5, 4) * HOUR;
      const repeats = random() < 0.3 ? Math.floor(between(1, 3)) : 0;
      busyUntil[siteIndex] = closedAt + DAY;

      overflowMarks(siteIndex, createdAt, repeats);
      cleanMark(siteIndex, closedAt);
      tasks.push(
        doneTask({
          key: `history-${tasks.length}`,
          siteIndex,
          createdAt,
          photoAt,
          closedAt,
          repeats,
          photoCheck: random() < 0.7 ? 'match' : 'doubt',
        }),
      );
    }
  }

  // Closed today with a photo «после»: the last site and five quiet history sites.
  const closedToday = [CLOSED_TODAY_SITE];
  for (let i = 3; closedToday.length <= CLOSED_TODAY_MORE && i < historySites; i += 9) {
    if (busyUntil[i] < now - 2 * DAY) closedToday.push(i);
  }
  for (let i = 0; closedToday.length <= CLOSED_TODAY_MORE && i < historySites; i += 1) {
    if (!closedToday.includes(i) && busyUntil[i] < now - 2 * DAY) closedToday.push(i);
  }
  for (const siteIndex of closedToday) {
    const createdAt = now - between(14, 20) * HOUR;
    const closedAt = now - between(1, 11) * HOUR;
    const photoAt = closedAt - between(0.5, 2) * HOUR;
    overflowMarks(siteIndex, createdAt, 0);
    cleanMark(siteIndex, closedAt);
    tasks.push(
      doneTask({
        key: `today-${siteIndex}`,
        siteIndex,
        createdAt,
        photoAt,
        closedAt,
        repeats: 0,
        photoCheck: 'match',
      }),
    );
  }

  // Where every other history site stands now: a mark from the last 12 hours.
  for (let siteIndex = 0; siteIndex < historySites; siteIndex += 1) {
    if (closedToday.includes(siteIndex)) continue;
    const status = random() < 0.75 ? 'clean' : 'full';
    reports.push({
      siteIndex,
      status,
      reporter_role: pick(['resident', 'inspector', 'carrier']),
      photo: status === 'clean' ? 'clean' : 'overflow',
      created_at: now - between(0.5, 11.5) * HOUR,
    });
  }

  // Live scenarios: the overflow marks go through the real rule.
  for (const scenario of WASTE_SCENARIOS) {
    const [first] = scenario.reports;
    const createdAt = now - first * HOUR;
    for (const hoursAgo of scenario.reports) {
      reports.push({
        siteIndex: scenario.siteIndex,
        status: 'overflowing',
        reporter_role: 'resident',
        photo: 'overflow',
        created_at: now - hoursAgo * HOUR,
        via: 'rule',
      });
    }
    const task = {
      key: `scenario-${scenario.siteIndex}`,
      siteIndex: scenario.siteIndex,
      via: 'rule',
      status: scenario.state,
      before_photo: 'overflow',
      after_photo: null,
      report_count: scenario.reports.length,
      photo_check: null,
      created_at: createdAt,
      due_at: createdAt + DEADLINE,
      after_photo_at: null,
      closed_at: null,
      escalated_at: null,
      events: [],
    };
    if (scenario.state === 'needs_review') {
      // The carrier sent the photo; the angle differs, so an employee looks.
      const photoAt = now - scenario.photoAgo * HOUR;
      Object.assign(task, {
        after_photo: 'clean',
        after_photo_at: photoAt,
        photo_check: 'doubt',
        photo_check_note: 'Ракурс отличается, нужен просмотр сотрудником.',
      });
      cleanMark(scenario.siteIndex, photoAt, 'carrier');
    }
    tasks.push(task);
  }

  reports.sort((a, b) => a.created_at - b.created_at || a.siteIndex - b.siteIndex);
  const last = new Map();
  for (const report of reports) last.set(report.siteIndex, report);
  const siteStates = [...last.values()]
    .sort((a, b) => a.siteIndex - b.siteIndex)
    .map((report) => ({
      siteIndex: report.siteIndex,
      status: report.status,
      status_at: report.created_at,
      photo: report.photo,
    }));

  return { sites, tasks, reports, siteStates };
}

/* ------------------------------ District voice ------------------------------ */

export const BODIES = {
  'Вода и канализация': [
    'Нет воды второй день',
    'Слабый напор воды',
    'Течёт труба во дворе',
    'Запах из канализации',
  ],
  'Дороги и тротуары': [
    'Яма на проезжей части',
    'Разбит тротуар',
    'Нет дорожной разметки',
    'После ремонта не убрали мусор',
  ],
  'Уличное освещение': ['Не горит фонарь', 'Темно на всей улице вечером', 'Фонарь горит днём'],
  Отопление: ['Холодные батареи', 'Отопление включили не во всём доме', 'Слабо греют батареи'],
  'Мусор и благоустройство': [
    'Давно не вывозили мусор',
    'Стихийная свалка',
    'Нужна урна у остановки',
    'Сломана детская площадка',
  ],
  'Общественный транспорт': [
    'Автобус ходит редко',
    'Нет расписания на остановке',
    'Сломан навес остановки',
  ],
  Другое: ['Бродячие собаки во дворе', 'Вопрос по работе акимата'],
};

// Heating climbs and transport falls, so "Темы и районы" has growth to show.
const RECENT_WEIGHT = {
  'Вода и канализация': 3,
  'Дороги и тротуары': 3,
  'Уличное освещение': 2,
  Отопление: 6,
  'Мусор и благоустройство': 3,
  'Общественный транспорт': 1,
  Другое: 1,
};
const EARLIER_WEIGHT = {
  'Вода и канализация': 3,
  'Дороги и тротуары': 4,
  'Уличное освещение': 2,
  Отопление: 1,
  'Мусор и благоустройство': 3,
  'Общественный транспорт': 4,
  Другое: 1,
};

const SOURCES = ['manual', 'manual', 'telegram', 'telegram', 'voice', 'csv'];

/**
 * Systemic problems. `appeals`: days ago of each appeal; the fifth one makes
 * the problem (the rule's 5 appeals within 300 m). `resolvedAgo`: days ago it
 * was resolved. `dueDays`: the service's deadline from the problem's birth.
 */
const PROBLEMS = [
  {
    topic: 'Мусор и благоустройство',
    place: 'Курчатов, центр',
    lat: 50.756,
    lng: 78.542,
    appeals: [16, 14.5, 13, 12.2, 11.6, 11],
    dueDays: 14,
    resolvedAgo: 9.4,
    note: 'Ликвидирована свалка, установлены дополнительные контейнеры.',
    after_photo: 'clean',
  },
  {
    topic: 'Дороги и тротуары',
    place: 'Семей, район вокзала',
    lat: 50.405,
    lng: 80.215,
    appeals: [15, 13.5, 12, 10.4, 9, 8, 6.5],
    dueDays: 30,
    resolvedAgo: 3,
    note: 'Ямы на подъезде к вокзалу заделаны, тротуар восстановлен.',
    after_photo: 'road',
  },
  {
    topic: 'Уличное освещение',
    place: 'Аягоз, центр',
    lat: 47.964,
    lng: 80.436,
    appeals: [12, 11, 10.2, 9.3, 8.5],
    dueDays: 14,
    resolvedAgo: 1.2,
    note: 'Заменены лампы и кабель на трёх опорах, освещение восстановлено.',
    after_photo: 'lighting',
  },
  {
    // Overdue: born 16 days ago with a 14-day deadline.
    topic: 'Вода и канализация',
    place: 'Семей, микрорайон Восточный',
    lat: 50.418,
    lng: 80.255,
    appeals: [20, 18.5, 17.6, 16.8, 16, 12, 7.5, 3.2, 0.8],
    dueDays: 14,
    inProgressAfter: 2,
  },
  {
    // In work, on time: heating complaints of the last days.
    topic: 'Отопление',
    place: 'Семей, улица Кутжанова',
    lat: 50.43,
    lng: 80.27,
    appeals: [5, 4, 3, 2.2, 1.5, 0.3],
    dueDays: 14,
  },
];

// Scattered appeals: how many per period (days ago), so both last weeks are full.
const NOISE = [
  { from: 0.2, to: 7, count: 14 },
  { from: 7, to: 14, count: 12 },
  { from: 14, to: 60, count: 44 },
];
const RECENT_DAYS = 30;

function weightedPick(random, weights) {
  const entries = Object.entries(weights);
  let left = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [name, weight] of entries) {
    left -= weight;
    if (left <= 0) return name;
  }
  return entries[0][0];
}

function buildVoice(now, random, between, pick) {
  const problems = PROBLEMS.map((spec, index) => {
    const appeals = spec.appeals.map((daysAgo) => ({
      topic: spec.topic,
      body: pick(BODIES[spec.topic]),
      source: pick(SOURCES),
      address: spec.place,
      lat: spec.lat + between(-0.001, 0.001),
      lng: spec.lng + between(-0.001, 0.001),
      created_at: now - daysAgo * DAY,
    }));
    const createdAt = appeals[4].created_at;
    const resolved = spec.resolvedAgo !== undefined;
    return {
      key: `problem-${index}`,
      topic: spec.topic,
      place: spec.place,
      lat: spec.lat,
      lng: spec.lng,
      appeals,
      status: resolved ? 'resolved' : 'open',
      created_at: createdAt,
      due_at: createdAt + spec.dueDays * DAY,
      in_progress_at: spec.inProgressAfter ? createdAt + spec.inProgressAfter * DAY : null,
      resolved_at: resolved ? now - spec.resolvedAgo * DAY : null,
      note: spec.note ?? null,
      after_photo: spec.after_photo ?? null,
    };
  });

  const appeals = [];
  for (const period of NOISE) {
    for (let n = 0; n < period.count; n += 1) {
      const daysAgo = between(period.from, period.to);
      const topic = weightedPick(random, daysAgo <= RECENT_DAYS ? RECENT_WEIGHT : EARLIER_WEIGHT);
      // Spread widely, so scattered appeals never form a cluster by chance.
      appeals.push({
        topic,
        body: pick(BODIES[topic]),
        source: pick(SOURCES),
        districtSlot: Math.floor(random() * 1000),
        addressOnly: random() < 0.15,
        offsetLat: between(-0.12, 0.12),
        offsetLng: between(-0.12, 0.12),
        created_at: now - daysAgo * DAY,
      });
    }
  }
  appeals.sort((a, b) => a.created_at - b.created_at);
  return { problems, appeals };
}

/* ------------------------------ Both ------------------------------ */

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const TIME_FIELDS = [
  'created_at',
  'due_at',
  'after_photo_at',
  'closed_at',
  'escalated_at',
  'status_at',
  'in_progress_at',
  'resolved_at',
  'at',
];

/** Every time as an ISO string, so the result is plain data. */
function toIso(value) {
  if (Array.isArray(value)) return value.map(toIso);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        TIME_FIELDS.includes(key) ? iso(item) : toIso(item),
      ]),
    );
  }
  return value;
}

/** The whole demo story for `now` (ms). */
export function buildDemoTimeline(now) {
  const random = createRandom(SEED);
  const between = (min, max) => min + random() * (max - min);
  const pick = (items) => items[Math.floor(random() * items.length)];
  const waste = buildWaste(now, random, between, pick);
  const voice = buildVoice(now, random, between, pick);
  return toIso({ now, waste, voice });
}
