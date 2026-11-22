/** Summary for the housing department. Plain counting, no models. */
import { translate } from '../i18n/messages.js';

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

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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

function buildFreshness(sites, settings, now, lang) {
  const staleMs = (Number(settings?.status_stale_hours) || DEFAULT_STALE_HOURS) * MS_PER_HOUR;
  // A site nobody has reported on counts against the share: it isn't monitored.
  const fresh = sites.filter(
    (site) => site.status_at && now - Date.parse(site.status_at) <= staleMs,
  ).length;
  const value = percent(fresh, sites.length);
  return {
    id: 'fresh',
    label: translate(lang, 'summary.freshLabel'),
    value,
    unit: '%',
    detail: translate(lang, 'summary.freshDetail', {
      fresh,
      total: sites.length,
      hours: staleMs / MS_PER_HOUR,
    }),
    target: translate(lang, 'summary.freshTarget', { percent: TARGETS.freshPercent }),
    met: atLeast(value, TARGETS.freshPercent),
  };
}

function buildReaction(tasks, lang) {
  const answered = tasks.filter((task) => task.after_photo_at);
  const totalHours = answered.reduce(
    (sum, task) =>
      sum + (Date.parse(task.after_photo_at) - Date.parse(task.created_at)) / MS_PER_HOUR,
    0,
  );
  const value = answered.length > 0 ? Math.round((totalHours / answered.length) * 10) / 10 : null;
  return {
    id: 'reaction',
    label: translate(lang, 'summary.reactionLabel'),
    value,
    unit: translate(lang, 'summary.hoursUnit'),
    detail: translate(lang, 'summary.reactionDetail', { n: answered.length }),
    target: translate(lang, 'summary.reactionTarget', { hours: TARGETS.reactionHours }),
    met: atMost(value, TARGETS.reactionHours),
  };
}

function buildAfterPhoto(tasks, now, lang) {
  // Closing requires a photo, so counting only closed tasks would always give
  // 100%. Tasks past their deadline without a photo are what lowers this.
  const expected = tasks.filter((task) => task.after_photo_at || Date.parse(task.due_at) < now);
  const withPhoto = expected.filter((task) => task.after_photo_at).length;
  const value = percent(withPhoto, expected.length);
  return {
    id: 'afterPhoto',
    label: translate(lang, 'summary.afterLabel'),
    value,
    unit: '%',
    detail: translate(lang, 'summary.afterDetail', { withPhoto, expected: expected.length }),
    target: translate(lang, 'summary.afterTarget', { percent: TARGETS.afterPhotoPercent }),
    met: atLeast(value, TARGETS.afterPhotoPercent),
  };
}

function buildWeekdays(reports, timeZone, lang) {
  const format = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone });
  const counts = new Map(WEEKDAYS.map((id) => [id, 0]));
  for (const report of reports) {
    if (report.status !== 'overflowing') continue;
    const day = format.format(new Date(report.created_at));
    counts.set(day, counts.get(day) + 1);
  }
  return WEEKDAYS.map((id) => ({
    id,
    label: translate(lang, `weekday.${id}`),
    count: counts.get(id),
  }));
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

const MS_PER_DAY = 86_400_000;

/**
 * Per day of the period: overflow reports and tasks finished (after photo).
 * Days are calendar days in the direction's time zone.
 */
function buildDaily(reports, tasks, days, now, timeZone) {
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone });
  const rows = new Map();
  for (let i = days - 1; i >= 0; i -= 1) {
    rows.set(dayOf.format(new Date(now - i * MS_PER_DAY)), { overflows: 0, closed: 0 });
  }
  for (const report of reports) {
    if (report.status !== 'overflowing') continue;
    const row = rows.get(dayOf.format(new Date(report.created_at)));
    if (row) row.overflows += 1;
  }
  for (const task of tasks) {
    if (!task.after_photo_at) continue;
    const row = rows.get(dayOf.format(new Date(task.after_photo_at)));
    if (row) row.closed += 1;
  }
  return [...rows].map(([date, row]) => ({ date, ...row }));
}

/**
 * @param {object} input
 * @param {object[]} input.sites active sites
 * @param {object[]} input.tasks tasks created in the period
 * @param {object[]} input.reports status reports created in the period
 * @param {object} input.settings direction settings
 * @param {number} [input.now]
 * @param {string} [input.lang]
 * @param {number} [input.days] length of the period, for the per-day figures
 */
export function buildWasteSummary({
  sites,
  tasks,
  reports,
  settings,
  now = Date.now(),
  lang = 'ru',
  days = DEFAULT_PERIOD_DAYS,
}) {
  const timeZone = settings?.time_zone || DEFAULT_TIME_ZONE;
  return {
    kpis: [
      buildFreshness(sites, settings, now, lang),
      buildReaction(tasks, lang),
      buildAfterPhoto(tasks, now, lang),
    ],
    weekdays: buildWeekdays(reports, timeZone, lang),
    sites: buildSiteRows(sites, tasks, reports),
    daily: buildDaily(reports, tasks, days, now, timeZone),
  };
}

export function formatKpiValue(kpi, lang = 'ru') {
  return kpi.value === null ? translate(lang, 'summary.noData') : `${kpi.value}${kpi.unit}`;
}

export function kpiVerdict(kpi, lang = 'ru') {
  if (kpi.met === null) return translate(lang, 'summary.noData');
  return translate(lang, kpi.met ? 'summary.met' : 'summary.notMet');
}

/** Sheets for the Excel export, in the shape write-excel-file expects. */
export function buildSummarySheets(summary, { periodDays, directionName, lang = 'ru' }) {
  const t = (key, params) => translate(lang, key, params);
  const head = (...titles) => titles.map((value) => ({ value, fontWeight: 'bold' }));

  return [
    {
      sheet: t('excel.kpis'),
      columns: [{ width: 42 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 50 }],
      data: [
        [
          {
            value: t('excel.heading', { name: directionName, days: periodDays }),
            fontWeight: 'bold',
          },
        ],
        head(
          t('excel.kpi'),
          t('excel.value'),
          t('excel.target'),
          t('excel.result'),
          t('excel.how'),
        ),
        ...summary.kpis.map((kpi) => [
          { value: kpi.label },
          { value: formatKpiValue(kpi, lang) },
          { value: kpi.target },
          { value: kpiVerdict(kpi, lang) },
          { value: kpi.detail },
        ]),
      ],
    },
    {
      sheet: t('excel.weekdays'),
      columns: [{ width: 18 }, { width: 16 }],
      data: [
        head(t('excel.day'), t('excel.overflows')),
        ...summary.weekdays.map((day) => [
          { value: day.label },
          { value: day.count, type: Number },
        ]),
      ],
    },
    {
      sheet: t('excel.sites'),
      columns: [{ width: 10 }, { width: 44 }, { width: 14 }, { width: 12 }, { width: 12 }],
      data: [
        head(
          t('excel.code'),
          t('excel.address'),
          t('excel.overflows'),
          t('excel.repeats'),
          t('excel.tasks'),
        ),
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
