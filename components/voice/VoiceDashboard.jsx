'use client';

import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ChevronDown, ChevronUp, Clock3, Hourglass, Printer } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { describeGrowth } from '../../lib/voice/analytics';
import { rateServices } from '../../lib/waste/ratings';
import { InstructionForm } from './InstructionForm';

const MS_PER_DAY = 86_400_000;
// Open and nobody has written anything for this long: the problem has stalled.
const STALL_DAYS = 3;
// Due within this many days: worth a reminder today.
const DUE_SOON_DAYS = 2;
const PERIOD_OPTIONS = [7, 30, 90];

// Two series, two hues that stay apart for every kind of colour vision.
const APPEALS_COLOR = '#0b4ea2';
const RESOLVED_COLOR = '#d97706';

const TEXT = {
  ru: {
    title: 'Панель руководства',
    lead: 'Обращения, сроки и работа служб по области. Цифры считаются по правилам, их можно проверить вручную.',
    period: 'Период',
    days: '{n} дн.',
    print: 'Печать / PDF',
    kpiAppeals: 'Обращений',
    kpiOpen: 'Открытых проблем',
    kpiOverdue: 'Срок прошёл',
    kpiResolved: 'Решено за период',
    kpiOnTime: 'Решено в срок',
    kpiAvg: 'Среднее время решения',
    avgDays: '{n} дн.',
    vsBefore: '{sign}{n}% к прошлому периоду',
    noBefore: 'не с чем сравнить',
    chartTitle: 'Обращения и решённые проблемы по дням',
    chartAppeals: 'Обращения',
    chartResolved: 'Решено проблем',
    control: 'Контрольная доска',
    controlLead: 'С чего начать: что просрочено, что стоит без движения и у чего скоро срок.',
    colOverdue: 'Срок прошёл',
    colStalled: 'Без движения {n} дн.+',
    colSoon: 'Срок в ближайшие {n} дн.',
    empty: 'Пусто — хорошо.',
    overdueBy: 'просрочено на {n} дн.',
    dueIn: 'срок через {n} дн.',
    dueToday: 'срок сегодня',
    silentFor: 'без новостей {n} дн.',
    appeals: 'обращений: {n}',
    responsible: 'Ответственный: {name}',
    lastNews: 'Последнее: {note}',
    noNews: 'Новостей от службы нет.',
    districts: 'Районы',
    colDistrict: 'Район',
    colAppeals: 'Обращений',
    colOpen: 'Открыто',
    colLate: 'Просрочено',
    services: 'Службы',
    servicesLead: 'Кто держит сроки. Лучшие сверху.',
    colService: 'Служба',
    colOnTime: 'В срок',
    colResidents: 'Жители: решено / нет',
    growing: 'Что растёт',
    growingLead: 'Темы, по которым обращений больше, чем в прошлом периоде.',
    nothingGrows: 'Роста нет.',
    noDistrict: 'Район не определён',
  },
  kk: {
    title: 'Басшылық панелі',
    lead: 'Облыс бойынша өтініштер, мерзімдер және қызметтер жұмысы. Сандар ереже бойынша есептеледі, оларды қолмен тексеруге болады.',
    period: 'Кезең',
    days: '{n} күн',
    print: 'Басып шығару / PDF',
    kpiAppeals: 'Өтініштер',
    kpiOpen: 'Ашық мәселелер',
    kpiOverdue: 'Мерзімі өтті',
    kpiResolved: 'Кезеңде шешілді',
    kpiOnTime: 'Мерзімінде шешілді',
    kpiAvg: 'Орташа шешу уақыты',
    avgDays: '{n} күн',
    vsBefore: 'өткен кезеңге {sign}{n}%',
    noBefore: 'салыстыратын дерек жоқ',
    chartTitle: 'Күн сайынғы өтініштер мен шешілген мәселелер',
    chartAppeals: 'Өтініштер',
    chartResolved: 'Шешілген мәселелер',
    control: 'Бақылау тақтасы',
    controlLead:
      'Неден бастау керек: мерзімі өткені, қозғалыссыз тұрғаны және мерзімі жақындағаны.',
    colOverdue: 'Мерзімі өтті',
    colStalled: '{n}+ күн қозғалыссыз',
    colSoon: 'Мерзімі {n} күн ішінде',
    empty: 'Бос — бұл жақсы.',
    overdueBy: '{n} күнге кешікті',
    dueIn: 'мерзімі {n} күннен кейін',
    dueToday: 'мерзімі бүгін',
    silentFor: '{n} күн жаңалық жоқ',
    appeals: '{n} өтініш',
    responsible: 'Жауапты: {name}',
    lastNews: 'Соңғысы: {note}',
    noNews: 'Қызметтен жаңалық жоқ.',
    districts: 'Аудандар',
    colDistrict: 'Аудан',
    colAppeals: 'Өтініштер',
    colOpen: 'Ашық',
    colLate: 'Кешіккен',
    services: 'Қызметтер',
    servicesLead: 'Мерзімді кім сақтайды. Үздіктері жоғарыда.',
    colService: 'Қызмет',
    colOnTime: 'Мерзімінде',
    colResidents: 'Тұрғындар: шешілді / жоқ',
    growing: 'Не өсуде',
    growingLead: 'Өткен кезеңге қарағанда өтініштер көбейген тақырыптар.',
    nothingGrows: 'Өсу жоқ.',
    noDistrict: 'Аудан анықталмаған',
  },
};

function say(lang, key, params) {
  const template = TEXT[lang]?.[key] ?? TEXT.ru[key] ?? key;
  return params
    ? template.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''))
    : template;
}

function percentChange(current, previous) {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

function wholeDays(ms) {
  return Math.max(0, Math.floor(ms / MS_PER_DAY));
}

function Kpi({ label, value, note, tone = 'text-city-text' }) {
  return (
    <div className="rounded-xl border border-city-border bg-white px-4 py-3">
      <p className="text-[12px] text-city-muted">{label}</p>
      <p className={`mt-1 text-[28px] font-semibold leading-none tabular-nums ${tone}`}>{value}</p>
      {note && <p className="mt-1.5 text-[12px] text-city-muted">{note}</p>}
    </div>
  );
}

function ChartTooltip({ active, payload, label, lang }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-city-border bg-white px-3 py-2 text-[12px] shadow-matte-xl">
      <p className="font-semibold text-city-text">
        {new Date(label).toLocaleDateString(lang === 'kk' ? 'kk-KZ' : 'ru-RU')}
      </p>
      {payload.map((item) => (
        <p key={item.dataKey} className="mt-0.5 flex items-center gap-1.5 text-city-text">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ background: item.color }}
          />
          {item.name}: <span className="font-semibold tabular-nums">{item.value}</span>
        </p>
      ))}
    </div>
  );
}

/** A problem on the control board; opens to show who is on it and the latest news. */
function ControlItem({ problem, reason, tone, roleId, onDone }) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  const last = problem.updates?.[0];
  return (
    <li className="rounded-xl border border-city-border bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-city-text">
            {problem.topicName}
          </span>
          <span className="block text-[12px] text-city-muted">
            {problem.districtName ?? say(lang, 'noDistrict')} ·{' '}
            {say(lang, 'appeals', { n: problem.appeal_count })}
          </span>
          <span className={`block text-[12px] font-semibold ${tone}`}>{reason}</span>
        </span>
        {open ? (
          <ChevronUp size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-city-muted" />
        ) : (
          <ChevronDown size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-city-muted" />
        )}
      </button>
      {open && (
        <div className="border-t border-city-border px-3 py-2 text-[13px] text-city-text">
          <p>{say(lang, 'responsible', { name: problem.serviceName ?? '—' })}</p>
          <p className="mt-1 text-city-muted">
            {last?.note ? say(lang, 'lastNews', { note: last.note }) : say(lang, 'noNews')}
          </p>
          <InstructionForm problem={problem} roleId={roleId} onDone={onDone} />
        </div>
      )}
    </li>
  );
}

function ControlColumn({ title, icon: Icon, tone, items, roleId, onDone }) {
  const { lang } = useI18n();
  return (
    <section className="rounded-xl border border-city-border bg-white p-3">
      <h3 className={`flex items-center gap-1.5 text-[14px] font-semibold ${tone}`}>
        <Icon size={16} aria-hidden="true" />
        {title}
        <span className="ml-auto rounded-full bg-city-surface2 px-2 text-[12px] text-city-text">
          {items.length}
        </span>
      </h3>
      {items.length === 0 ? (
        <p className="mt-2 text-[13px] text-city-muted">{say(lang, 'empty')}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {items.map(({ problem, reason }) => (
            <ControlItem
              key={problem.id}
              problem={problem}
              reason={reason}
              tone={tone}
              roleId={roleId}
              onDone={onDone}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What the head of the region looks at: the period in figures, the trend by
 * day, the problems that need a word today, and how districts and services do.
 */
export default function VoiceDashboard({ overview, days, setDays, exportButton, roleId, refresh }) {
  const { lang, localized } = useI18n();
  const text = (key, params) => say(lang, key, params);
  // Fixed when the screen opens, so every figure on it is counted from one moment.
  const [now] = useState(() => Date.now());

  const figures = useMemo(() => {
    const periodStart = now - days * MS_PER_DAY;
    const problems = overview.problems;
    const open = problems.filter((problem) => problem.status === 'open');
    const resolvedInPeriod = problems.filter(
      (problem) => problem.resolved_at && Date.parse(problem.resolved_at) >= periodStart,
    );
    const onTime = resolvedInPeriod.filter(
      (problem) => Date.parse(problem.resolved_at) <= Date.parse(problem.due_at),
    );
    const totalDays = resolvedInPeriod.reduce(
      (sum, problem) =>
        sum + (Date.parse(problem.resolved_at) - Date.parse(problem.created_at)) / MS_PER_DAY,
      0,
    );

    const resolvedByDay = new Map();
    for (const problem of resolvedInPeriod) {
      const day = new Date(problem.resolved_at).toISOString().slice(0, 10);
      resolvedByDay.set(day, (resolvedByDay.get(day) ?? 0) + 1);
    }
    const chart = (overview.analytics.daily ?? []).map((row) => ({
      date: row.date,
      appeals: row.appeals,
      resolved: resolvedByDay.get(row.date) ?? 0,
    }));

    const lastNewsAt = (problem) =>
      Math.max(
        Date.parse(problem.created_at),
        ...(problem.updates ?? []).map((update) => Date.parse(update.created_at)),
      );
    const overdue = open
      .filter((problem) => problem.overdue)
      .map((problem) => ({ problem, late: wholeDays(now - Date.parse(problem.due_at)) }))
      .sort((a, b) => b.late - a.late);
    const stalled = open
      .filter((problem) => !problem.overdue)
      .map((problem) => ({ problem, silent: wholeDays(now - lastNewsAt(problem)) }))
      .filter((row) => row.silent >= STALL_DAYS)
      .sort((a, b) => b.silent - a.silent);
    const soon = open
      .filter((problem) => !problem.overdue)
      .map((problem) => ({ problem, left: (Date.parse(problem.due_at) - now) / MS_PER_DAY }))
      .filter((row) => row.left <= DUE_SOON_DAYS)
      .sort((a, b) => a.left - b.left);

    const districtRows = new Map(
      overview.analytics.districts.map((row) => [row.id, { ...row, open: 0, overdue: 0 }]),
    );
    for (const problem of open) {
      const row = districtRows.get(problem.district_id);
      if (!row) continue;
      row.open += 1;
      if (problem.overdue) row.overdue += 1;
    }

    const ratings = new Map();
    for (const problem of problems) {
      if (!problem.ratings) continue;
      const row = ratings.get(problem.service_id) ?? { solved: 0, unsolved: 0 };
      row.solved += problem.ratings.solved;
      row.unsolved += problem.ratings.unsolved;
      ratings.set(problem.service_id, row);
    }

    return {
      open: open.length,
      overdueCount: overdue.length,
      resolved: resolvedInPeriod.length,
      onTimePercent:
        resolvedInPeriod.length > 0
          ? Math.round((onTime.length / resolvedInPeriod.length) * 100)
          : null,
      averageDays:
        resolvedInPeriod.length > 0
          ? Math.round((totalDays / resolvedInPeriod.length) * 10) / 10
          : null,
      chart,
      overdue,
      stalled,
      soon,
      districts: [...districtRows.values()]
        .filter((row) => row.count > 0 || row.open > 0)
        .sort((a, b) => b.overdue - a.overdue || b.count - a.count),
      services: rateServices(problems, overview.services, now),
      ratings,
      growing: overview.analytics.topics.filter((row) => row.growth !== null && row.growth > 0),
    };
  }, [overview, days, now]);

  const change = percentChange(overview.analytics.total, overview.analytics.previousTotal ?? 0);

  return (
    <div className="mx-auto w-full max-w-[1200px] px-3 pb-24 pt-5 sm:px-5 sm:pt-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-[720px]">
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text">
            {text('title')}
          </h1>
          <p className="mt-1 text-[14px] leading-6 text-city-muted">{text('lead')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span className="text-[13px] text-city-muted">{text('period')}</span>
          {PERIOD_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={days === option}
              onClick={() => setDays(option)}
              className={`min-h-10 rounded-full px-3.5 text-[13px] font-semibold ${
                days === option
                  ? 'bg-gov-600 text-white'
                  : 'border border-white/90 bg-white/60 text-city-text hover:bg-white'
              }`}
            >
              {text('days', { n: option })}
            </button>
          ))}
          {exportButton}
          <button
            type="button"
            onClick={() => window.print()}
            className="flex min-h-11 items-center gap-1.5 rounded-lg border border-city-border-hover bg-white px-3 text-[14px] font-medium text-city-text"
          >
            <Printer size={16} aria-hidden="true" />
            {text('print')}
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        <Kpi
          label={text('kpiAppeals')}
          value={overview.analytics.total}
          note={
            change === null
              ? text('noBefore')
              : text('vsBefore', { sign: change > 0 ? '+' : '', n: change })
          }
        />
        <Kpi label={text('kpiOpen')} value={figures.open} />
        <Kpi
          label={text('kpiOverdue')}
          value={figures.overdueCount}
          tone={figures.overdueCount > 0 ? 'text-rose-700' : 'text-city-text'}
        />
        <Kpi label={text('kpiResolved')} value={figures.resolved} tone="text-emerald-700" />
        <Kpi
          label={text('kpiOnTime')}
          value={figures.onTimePercent === null ? '—' : `${figures.onTimePercent}%`}
        />
        <Kpi
          label={text('kpiAvg')}
          value={figures.averageDays === null ? '—' : text('avgDays', { n: figures.averageDays })}
        />
      </div>

      <section className="mt-4 rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[15px] font-semibold text-city-text">{text('chartTitle')}</h2>
        <div className="mt-3 h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={figures.chart} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="dashAppeals" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={APPEALS_COLOR} stopOpacity={0.22} />
                  <stop offset="100%" stopColor={APPEALS_COLOR} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(value) => `${value.slice(8, 10)}.${value.slice(5, 7)}`}
                tick={{ fontSize: 11, fill: '#6b7280' }}
                tickLine={false}
                axisLine={false}
                minTickGap={18}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: '#6b7280' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<ChartTooltip lang={lang} />} />
              <Legend
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 12, color: '#111827' }}
              />
              <Area
                type="monotone"
                dataKey="appeals"
                name={text('chartAppeals')}
                stroke={APPEALS_COLOR}
                strokeWidth={2}
                fill="url(#dashAppeals)"
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="resolved"
                name={text('chartResolved')}
                stroke={RESOLVED_COLOR}
                strokeWidth={2}
                fill="transparent"
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="mt-4">
        <h2 className="text-[17px] font-semibold text-city-text">{text('control')}</h2>
        <p className="text-[13px] text-city-muted">{text('controlLead')}</p>
        <div className="mt-2 grid gap-3 lg:grid-cols-3">
          <ControlColumn
            roleId={roleId}
            onDone={refresh}
            title={text('colOverdue')}
            icon={AlertTriangle}
            tone="text-rose-700"
            items={figures.overdue.map(({ problem, late }) => ({
              problem,
              reason: text('overdueBy', { n: late }),
            }))}
          />
          <ControlColumn
            roleId={roleId}
            onDone={refresh}
            title={text('colStalled', { n: STALL_DAYS })}
            icon={Hourglass}
            tone="text-amber-800"
            items={figures.stalled.map(({ problem, silent }) => ({
              problem,
              reason: text('silentFor', { n: silent }),
            }))}
          />
          <ControlColumn
            roleId={roleId}
            onDone={refresh}
            title={text('colSoon', { n: DUE_SOON_DAYS })}
            icon={Clock3}
            tone="text-gov-700"
            items={figures.soon.map(({ problem, left }) => ({
              problem,
              reason: left < 1 ? text('dueToday') : text('dueIn', { n: Math.floor(left) }),
            }))}
          />
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-city-border bg-white p-4">
          <h2 className="text-[15px] font-semibold text-city-text">{text('districts')}</h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-city-muted">
                <tr>
                  <th scope="col" className="py-1.5 pr-3 font-medium">
                    {text('colDistrict')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">
                    {text('colAppeals')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">
                    {text('colOpen')}
                  </th>
                  <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                    {text('colLate')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {figures.districts.map((row) => (
                  <tr key={row.id} className="border-t border-city-border text-city-text">
                    <td className="py-1.5 pr-3">{localized(row, 'name')}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.count}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.open}</td>
                    <td
                      className={`py-1.5 pl-2 text-right tabular-nums ${row.overdue > 0 ? 'font-semibold text-rose-700' : ''}`}
                    >
                      {row.overdue}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-city-border bg-white p-4">
          <h2 className="text-[15px] font-semibold text-city-text">{text('services')}</h2>
          <p className="text-[12px] text-city-muted">{text('servicesLead')}</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-city-muted">
                <tr>
                  <th scope="col" className="py-1.5 pr-3 font-medium">
                    {text('colService')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">
                    {text('colOnTime')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">
                    {text('colOpen')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">
                    {text('colLate')}
                  </th>
                  <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                    {text('colResidents')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {figures.services.map((row) => {
                  const residents = figures.ratings.get(row.id);
                  return (
                    <tr key={row.id} className="border-t border-city-border text-city-text">
                      <td className="py-1.5 pr-3">{localized(row.service, 'name')}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {row.onTimePercent === null ? '—' : `${row.onTimePercent}%`}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{row.open}</td>
                      <td
                        className={`px-2 py-1.5 text-right tabular-nums ${row.overdue > 0 ? 'font-semibold text-rose-700' : ''}`}
                      >
                        {row.overdue}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {residents ? `${residents.solved} / ${residents.unsolved}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="mt-4 rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[15px] font-semibold text-city-text">{text('growing')}</h2>
        <p className="text-[12px] text-city-muted">{text('growingLead')}</p>
        {figures.growing.length === 0 ? (
          <p className="mt-2 text-[13px] text-city-muted">{text('nothingGrows')}</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {figures.growing.map((row) => (
              <li
                key={row.id}
                className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[13px] text-amber-900"
              >
                {localized(row, 'name')}: {row.current} ·{' '}
                <span className="font-semibold">{describeGrowth(row, lang)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
