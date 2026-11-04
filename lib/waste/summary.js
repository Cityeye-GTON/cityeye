/** Summary for the housing department. Plain counting, no models. */

const MS_PER_HOUR = 3_600_000;
const DEFAULT_STALE_HOURS = 24;
const DEFAULT_TIME_ZONE = 'Asia/Almaty';

export const PERIOD_OPTIONS = [7, 30, 90];
export const DEFAULT_PERIOD_DAYS = 30;

const TARGETS = {
  freshPercent: 90,
  reactionHours: 24,
  afterPhotoPercent: 90,
};

const WEEKDAYS = [
  { id: 'Mon', label: 'Понедельник' },
  { id: 'Tue', label: 'Вторник' },
  { id: 'Wed', label: 'Среда' },
  { id: 'Thu', label: 'Четверг' },
  { id: 'Fri', label: 'Пятница' },
  { id: 'Sat', label: 'Суббота' },
  { id: 'Sun', label: 'Воскресенье' },
];

function percent(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** A metric without data has no verdict, rather than looking like a failure. */
function atLeast(value, target) {
  return value === null ? null : value >= target;
}

function atMost(value, target) {
  return value === null ? null : value <= target;
}

function buildFreshness(sites, settings, now) {
  const staleMs = (Number(settings?.status_stale_hours) || DEFAULT_STALE_HOURS) * MS_PER_HOUR;
  // A site nobody has reported on counts against the share: it isn't monitored.
  const fresh = sites.filter(
    (site) => site.status_at && now - Date.parse(site.status_at) <= staleMs,
  ).length;
  const value = percent(fresh, sites.length);
  return {
    id: 'fresh',
    label: 'Площадки со свежим статусом',
    value,
    unit: '%',
    detail: `${fresh} из ${sites.length} не старше ${staleMs / MS_PER_HOUR} ч`,
    target: `цель ${TARGETS.freshPercent}–95%`,
    met: atLeast(value, TARGETS.freshPercent),
  };
}

function buildReaction(tasks) {
  const answered = tasks.filter((task) => task.after_photo_at);
  const totalHours = answered.reduce(
    (sum, task) =>
      sum + (Date.parse(task.after_photo_at) - Date.parse(task.created_at)) / MS_PER_HOUR,
    0,
  );
  const value = answered.length > 0 ? Math.round((totalHours / answered.length) * 10) / 10 : null;
  return {
    id: 'reaction',
    label: 'Среднее время реакции перевозчика',
    value,
    unit: ' ч',
    detail: `от задания до фото «после», заданий: ${answered.length}`,
    target: `цель 12–${TARGETS.reactionHours} ч`,
    met: atMost(value, TARGETS.reactionHours),
  };
}

function buildAfterPhoto(tasks, now) {
  // Closing requires a photo, so counting only closed tasks would always give
  // 100%. Tasks past their deadline without a photo are what lowers this.
  const expected = tasks.filter((task) => task.after_photo_at || Date.parse(task.due_at) < now);
  const withPhoto = expected.filter((task) => task.after_photo_at).length;
  const value = percent(withPhoto, expected.length);
  return {
    id: 'afterPhoto',
    label: 'Вывозы с фото «после»',
    value,
    unit: '%',
    detail: `${withPhoto} из ${expected.length} заданий, у которых наступил срок`,
    target: `цель ${TARGETS.afterPhotoPercent}%+`,
    met: atLeast(value, TARGETS.afterPhotoPercent),
  };
}

function buildWeekdays(reports, timeZone) {
  const format = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone });
  const counts = new Map(WEEKDAYS.map((day) => [day.id, 0]));
  for (const report of reports) {
    if (report.status !== 'overflowing') continue;
    const day = format.format(new Date(report.created_at));
    counts.set(day, counts.get(day) + 1);
  }
  return WEEKDAYS.map((day) => ({ ...day, count: counts.get(day.id) }));
}

function buildSiteRows(sites, tasks, reports) {
  const rows = new Map(
    sites.map((site) => [
      site.id,
      { id: site.id, code: site.code, address: site.address, overflows: 0, reports: 0, tasks: 0 },
    ]),
  );

  for (const report of reports) {
    const row = rows.get(report.site_id);
    if (!row || report.status === 'clean') continue;
    row.reports += 1;
    if (report.status === 'overflowing') row.overflows += 1;
  }
  for (const task of tasks) {
    const row = rows.get(task.site_id);
    if (row) row.tasks += 1;
  }

  return [...rows.values()]
    .map((row) => ({ ...row, repeats: Math.max(0, row.reports - 1) }))
    .filter((row) => row.reports > 0 || row.tasks > 0)
    .sort(
      (a, b) => b.overflows - a.overflows || b.repeats - a.repeats || a.code.localeCompare(b.code),
    );
}

/**
 * @param {object} input
 * @param {object[]} input.sites active sites
 * @param {object[]} input.tasks tasks created in the period
 * @param {object[]} input.reports status reports created in the period
 * @param {object} input.settings direction settings
 * @param {number} [input.now]
 */
export function buildWasteSummary({ sites, tasks, reports, settings, now = Date.now() }) {
  const timeZone = settings?.time_zone || DEFAULT_TIME_ZONE;
  return {
    kpis: [buildFreshness(sites, settings, now), buildReaction(tasks), buildAfterPhoto(tasks, now)],
    weekdays: buildWeekdays(reports, timeZone),
    sites: buildSiteRows(sites, tasks, reports),
  };
}

export function formatKpiValue(kpi) {
  return kpi.value === null ? 'Нет данных' : `${kpi.value}${kpi.unit}`;
}

export function kpiVerdict(kpi) {
  if (kpi.met === null) return 'Нет данных';
  return kpi.met ? 'В цели' : 'Не в цели';
}

/** Sheets for the Excel export, in the shape write-excel-file expects. */
export function buildSummarySheets(summary, { periodDays, directionName }) {
  const head = (...titles) => titles.map((value) => ({ value, fontWeight: 'bold' }));

  return [
    {
      sheet: 'Показатели',
      columns: [{ width: 42 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 50 }],
      data: [
        [{ value: `${directionName}, за ${periodDays} дней`, fontWeight: 'bold' }],
        head('Показатель', 'Значение', 'Цель', 'Итог', 'Как считается'),
        ...summary.kpis.map((kpi) => [
          { value: kpi.label },
          { value: formatKpiValue(kpi) },
          { value: kpi.target },
          { value: kpiVerdict(kpi) },
          { value: kpi.detail },
        ]),
      ],
    },
    {
      sheet: 'По дням недели',
      columns: [{ width: 18 }, { width: 16 }],
      data: [
        head('День', 'Переполнений'),
        ...summary.weekdays.map((day) => [
          { value: day.label },
          { value: day.count, type: Number },
        ]),
      ],
    },
    {
      sheet: 'По площадкам',
      columns: [{ width: 10 }, { width: 44 }, { width: 14 }, { width: 12 }, { width: 12 }],
      data: [
        head('Код', 'Адрес', 'Переполнений', 'Повторных', 'Заданий'),
        ...summary.sites.map((row) => [
          { value: row.code },
          { value: row.address },
          { value: row.overflows, type: Number },
          { value: row.repeats, type: Number },
          { value: row.tasks, type: Number },
        ]),
      ],
    },
  ];
}
