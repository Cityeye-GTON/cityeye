'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { getSituation } from '../../lib/client/api';
import {
  createRefreshGate,
  INITIAL_ACCESS,
  nextAccessState,
} from '../../lib/directions/situationView';
import { useI18n } from '../../lib/i18n/useI18n';
import {
  EmptyText,
  EventList,
  formatClock,
  formatNumber,
  formatPercent,
  HotRow,
  KpiTile,
  Panel,
  plural,
  RatingTable,
} from './SituationParts';

const REFRESH_MS = 60_000;
// The first "no access" before any figures: ask again soon, not in a minute.
const RECHECK_MS = 5_000;
// A wall screen fits without scrolling from this size up; smaller ones scroll below the map.
const FILL_MIN_WIDTH = 1280;
const FILL_MIN_HEIGHT = 860;

const DAYS = ['день', 'дня', 'дней'];
const HOURS = ['час', 'часа', 'часов'];
const APPEALS = ['обращение', 'обращения', 'обращений'];

const days = (n) => `${formatNumber(n)} ${plural(n, DAYS)}`;
// Past two days, hours are hard to take in at a glance: «23 дня», not «553 часа».
const hours = (n) =>
  n >= 48 ? days(Math.floor(n / 24)) : `${formatNumber(n)} ${plural(n, HOURS)}`;

/** What differs between the territories: the figures, the urgent rows and the rankings. */
const KINDS = {
  voice: {
    kpis: (kpi) => [
      { label: 'Открытые проблемы', value: formatNumber(kpi.open) },
      { label: 'Просрочено', value: formatNumber(kpi.overdue), urgent: kpi.overdue > 0 },
      {
        label: 'Новые обращения за 7 дней',
        value: formatNumber(kpi.new_appeals_7d?.value),
        figure: kpi.new_appeals_7d,
        period: 'прошлые 7 дней',
      },
      {
        label: 'Решено за 7 дней',
        value: formatNumber(kpi.resolved_7d?.value),
        figure: kpi.resolved_7d,
        period: 'прошлые 7 дней',
      },
      {
        label: 'Среднее время решения, 30 дней',
        value: formatNumber(kpi.avg_days_30d, 1),
        // No resolved problems: a dash, and no unit next to it.
        unit: kpi.avg_days_30d === null ? null : 'дн.',
      },
      { label: 'Системные проблемы', value: formatNumber(kpi.systemic) },
    ],
    hotRow: (item) => ({
      key: item.id,
      title: item.topic,
      detail: [
        item.district,
        item.service,
        `${formatNumber(item.appeal_count)} ${plural(item.appeal_count, APPEALS)}`,
      ]
        .filter(Boolean)
        .join(' · '),
      badge:
        item.overdue_days !== undefined
          ? `просрочено на ${days(item.overdue_days)}`
          : item.due_in_days !== undefined
            ? item.due_in_days === 0
              ? 'срок сегодня'
              : `срок через ${days(item.due_in_days)}`
            : null,
      urgent: item.overdue_days !== undefined,
    }),
    ratings: (data) => [
      {
        title: 'Службы',
        note: 'за 30 дней, хуже — выше',
        rows: data.services,
        rowKey: (row) => row.name,
        columns: [
          { key: 'name', label: 'Служба', main: true },
          { key: 'overdue', label: 'Просрочено', align: 'right', urgent: (row) => row.overdue > 0 },
          { key: 'resolved_30d', label: 'Решено', align: 'right' },
          {
            key: 'on_time_pct',
            label: 'В срок',
            align: 'right',
            render: (row) => formatPercent(row.on_time_pct),
          },
          {
            key: 'avg_days_30d',
            label: 'Ср. дней',
            align: 'right',
            render: (row) => formatNumber(row.avg_days_30d, 1),
          },
        ],
      },
      {
        title: 'Районы',
        note: 'хуже — выше',
        rows: data.districts,
        rowKey: (row) => row.name,
        columns: [
          { key: 'name', label: 'Район', main: true },
          { key: 'overdue', label: 'Просрочено', align: 'right', urgent: (row) => row.overdue > 0 },
          { key: 'open', label: 'Открыто', align: 'right' },
          { key: 'appeals_30d', label: 'Обращений, 30 дн.', align: 'right' },
        ],
      },
    ],
  },
  waste: {
    kpis: (kpi) => [
      {
        label: 'Переполнены сейчас',
        value: formatNumber(kpi.overflowing),
        // Old statuses are not counted, as on the map; say how many there are.
        note: kpi.stale_sites > 0 ? `нет свежих данных: ${formatNumber(kpi.stale_sites)}` : null,
      },
      { label: 'Открытые задания', value: formatNumber(kpi.tasks_open) },
      {
        label: 'Просрочено',
        value: formatNumber(kpi.tasks_overdue),
        urgent: kpi.tasks_overdue > 0,
      },
      {
        label: 'Закрыто за 24 часа',
        value: formatNumber(kpi.closed_24h?.value),
        figure: kpi.closed_24h,
        period: 'прошлые 24 ч',
      },
      {
        label: 'Среднее время закрытия, 30 дней',
        value: formatNumber(kpi.avg_close_hours_30d, 1),
        unit: kpi.avg_close_hours_30d === null ? null : 'ч',
      },
      { label: 'Закрыто в срок, 30 дней', value: formatPercent(kpi.on_time_pct_30d) },
    ],
    hotRow: (item) => ({
      key: item.site,
      title: item.site,
      detail: item.address,
      badge:
        item.overdue_hours !== undefined
          ? `задание просрочено на ${hours(item.overdue_hours)}`
          : item.since_hours !== undefined
            ? `переполнена ${hours(item.since_hours)}, задания нет`
            : 'переполнена, задания нет',
      urgent: true,
    }),
    ratings: (data) => [
      {
        title: 'Площадки',
        note: 'за 30 дней, хуже — выше',
        wide: true,
        rows: data.sites,
        rowKey: (row) => row.code,
        columns: [
          { key: 'code', label: 'Площадка', main: true, className: 'whitespace-nowrap' },
          { key: 'address', label: 'Адрес' },
          {
            key: 'overdue_tasks',
            label: 'Просрочено',
            align: 'right',
            urgent: (row) => row.overdue_tasks > 0,
          },
          { key: 'overflow_reports_30d', label: 'Переполнений', align: 'right' },
          { key: 'tasks_30d', label: 'Заданий', align: 'right' },
          {
            key: 'on_time_pct',
            label: 'В срок',
            align: 'right',
            render: (row) => formatPercent(row.on_time_pct),
          },
        ],
      },
    ],
  },
};

const BUTTON =
  'inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-city-border-hover bg-white px-3 text-[14px] font-medium text-city-text hover:border-gov-600 hover:text-gov-700';

/** On a big screen the page fits the window exactly; smaller ones scroll as usual. */
// Measured again whenever the screen is shown: while hidden its position reads as 0.
function useFillHeight(rootRef, fullscreen, active) {
  const [height, setHeight] = useState(null);
  useLayoutEffect(() => {
    if (fullscreen || !active) return undefined;
    const measure = () => {
      const root = rootRef.current;
      if (!root) return;
      const fits = window.innerWidth >= FILL_MIN_WIDTH && window.innerHeight >= FILL_MIN_HEIGHT;
      const top = root.getBoundingClientRect().top + window.scrollY;
      setHeight(fits ? Math.max(0, window.innerHeight - top) : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [rootRef, fullscreen, active]);
  return fullscreen ? null : height;
}

function useFullscreen(rootRef, active) {
  const [supported] = useState(() => Boolean(document.fullscreenEnabled));
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!supported) return undefined;
    const sync = () => setOn(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [supported, rootRef]);
  // Another cabinet screen hides this one: a fullscreen hidden element would be a blank wall.
  useEffect(() => {
    if (!active && document.fullscreenElement && document.fullscreenElement === rootRef.current) {
      document.exitFullscreen().catch(() => {});
    }
  }, [active, rootRef]);
  const toggle = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else rootRef.current?.requestFullscreen().catch(() => {});
  }, [rootRef]);
  return { supported, on, toggle };
}

/**
 * The leadership's screen: six figures, the map, what is urgent now, rankings
 * and the latest events. It refreshes every minute while it is open and the
 * tab is visible. A lost connection keeps the last figures on screen; a lost
 * role (two "no access" answers in a row) stops the refresh and says so.
 *
 * @param {'voice'|'waste'} kind which API and which blocks
 * @param {React.ReactNode} map the cabinet's own map, with all its layers
 * @param {() => void} [onRefreshed] lets the cabinet refresh the map's data too
 */
export default function SituationScreen({ kind, direction, roleId, active, map, onRefreshed }) {
  const { localized } = useI18n();
  const config = KINDS[kind];
  const rootRef = useRef(null);
  const [data, setData] = useState(null);
  const [offline, setOffline] = useState(false);
  const [access, setAccess] = useState(INITIAL_ACCESS);
  const denied = access.denied;
  const fullscreen = useFullscreen(rootRef, active);
  const fillHeight = useFillHeight(rootRef, fullscreen.on, active);

  const onRefreshedRef = useRef(onRefreshed);
  useEffect(() => {
    onRefreshedRef.current = onRefreshed;
  }, [onRefreshed]);

  const hasDataRef = useRef(false);
  const accessRef = useRef(INITIAL_ACCESS);
  const recheckRef = useRef(null);
  const loadRef = useRef(null);
  // One request at a time; a late older answer never replaces newer figures.
  const [gate] = useState(createRefreshGate);
  useEffect(() => () => gate.stop(), [gate]);

  const applyStatus = useCallback((status) => {
    const next = nextAccessState(accessRef.current, status);
    accessRef.current = next;
    setAccess(next);
    return next;
  }, []);

  const load = useCallback(async () => {
    window.clearTimeout(recheckRef.current);
    const { id, signal } = gate.begin();
    try {
      const next = await getSituation(kind, direction.slug, roleId, { signal });
      if (!gate.isLatest(id)) return;
      hasDataRef.current = true;
      setData(next);
      setOffline(false);
      applyStatus(200);
      onRefreshedRef.current?.();
    } catch (error) {
      // Aborted by a newer request, or answered after one: that one decides.
      if (!gate.isLatest(id) || signal.aborted) return;
      const status = error?.status;
      if (status === 401 || status === 403) {
        // One "no access" may be a hiccup: old figures stay, and the next minute
        // asks again. With nothing on screen yet, ask again sooner.
        const next = applyStatus(status);
        if (!next.denied && !hasDataRef.current) {
          recheckRef.current = window.setTimeout(() => loadRef.current?.(), RECHECK_MS);
        }
      } else {
        setOffline(true);
      }
    }
  }, [kind, direction.slug, roleId, applyStatus, gate]);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Ask once on opening, then every minute, but only while someone can see it.
  useEffect(() => {
    if (!active || denied) return undefined;
    let lastAsked = 0;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      lastAsked = Date.now();
      load();
    };
    const onVisible = () => {
      if (Date.now() - lastAsked >= REFRESH_MS) ask();
    };
    ask();
    const timer = window.setInterval(ask, REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(recheckRef.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, denied, load]);

  if (denied) {
    return (
      <div className="flex flex-1 items-center justify-center px-5 py-16 text-center">
        <div className="max-w-[440px]">
          <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-city-text">
            Нет доступа
          </h1>
          <p className="mt-2 text-[14px] leading-6 text-city-muted">
            Ситуационный центр открыт руководству и акимату. Обновление остановлено.
          </p>
        </div>
      </div>
    );
  }

  const fill = Boolean(fillHeight) || fullscreen.on;
  const ratings = data ? config.ratings(data) : [];
  const hot = data ? data.hot.map(config.hotRow) : [];

  return (
    <div
      ref={rootRef}
      style={fillHeight ? { height: fillHeight } : undefined}
      className={`flex w-full flex-col gap-4 p-4 lg:px-6 ${
        fullscreen.on ? 'h-screen overflow-auto bg-[#f4f5f7]' : ''
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-city-text">
            Ситуационный центр
          </h1>
          <p className="text-[14px] text-city-muted">
            {localized(direction, 'name')} · {localized(direction, 'region')}
          </p>
        </div>
        {data?.is_demo_included && (
          <span className="rounded-[10px] border border-amber-300 bg-amber-50 px-2.5 py-1 text-[13px] font-medium text-amber-800">
            В данных есть примеры
          </span>
        )}
        {data && (
          <span
            role="status"
            className={`text-[14px] ${offline ? 'font-semibold text-amber-800' : 'text-city-muted'}`}
          >
            {offline
              ? `Нет связи, данные на ${formatClock(data.updated_at)}`
              : `Обновлено ${formatClock(data.updated_at)}`}
          </span>
        )}
        {fullscreen.supported && (
          <button type="button" onClick={fullscreen.toggle} className={BUTTON}>
            {fullscreen.on ? (
              <Minimize2 size={16} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} aria-hidden="true" />
            )}
            {fullscreen.on ? 'Выйти из полного экрана' : 'Во весь экран'}
          </button>
        )}
      </div>

      {!data ? (
        offline ? (
          <div
            role="alert"
            className="flex flex-1 flex-col items-center justify-center gap-3 rounded-[16px] border border-city-border bg-white p-8"
          >
            <p className="text-[15px] text-city-text">Нет связи. Данные не загрузились.</p>
            <button type="button" onClick={load} className={BUTTON}>
              Повторить
            </button>
          </div>
        ) : (
          <div
            className="min-h-[420px] flex-1 animate-pulse rounded-[16px] bg-city-surface2"
            aria-busy="true"
          />
        )
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {config.kpis(data.kpi).map((tile) => (
              <KpiTile key={tile.label} {...tile} />
            ))}
          </div>

          <div
            className={`grid gap-4 lg:grid-cols-[3fr_2fr] ${fill ? 'min-h-0 flex-[3_1_0%]' : ''}`}
          >
            <div
              className={`relative overflow-hidden rounded-[16px] border border-city-border bg-white ${
                fill ? 'min-h-[260px]' : 'h-[420px]'
              }`}
            >
              <div className="absolute inset-0">{map}</div>
            </div>
            <Panel
              title="Что горит сейчас"
              note={hot.length > 0 ? 'сначала просроченные' : null}
              className={fill ? '' : 'lg:h-[420px]'}
            >
              {hot.length === 0 ? (
                <EmptyText>Срочного нет</EmptyText>
              ) : (
                <ul className="divide-y divide-city-border">
                  {hot.map(({ key, ...row }) => (
                    <HotRow key={key} {...row} />
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          {/* Three columns fit a wall screen; a laptop gets two, the events below. */}
          <div
            className={`grid gap-4 ${fill ? 'min-h-0 flex-[2_1_0%] grid-cols-3' : 'lg:grid-cols-2'}`}
          >
            {ratings.map((rating) => (
              <Panel
                key={rating.title}
                title={rating.title}
                note={rating.note}
                className={`${rating.wide ? 'lg:col-span-2' : ''} ${fill ? '' : 'max-h-[420px]'}`}
              >
                <RatingTable columns={rating.columns} rows={rating.rows} rowKey={rating.rowKey} />
              </Panel>
            ))}
            <Panel title="Последние события" className={fill ? '' : 'max-h-[420px] lg:col-span-2'}>
              <EventList events={data.events} />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
