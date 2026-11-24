'use client';

import { useEffect, useState } from 'react';
import { useCurrentPlace, useTerritorySlug } from '../../lib/client/territory';
import { FIGURE_PERIOD, figureChange, formatDays } from '../../lib/client/statsFormat';

/**
 * The four 30-day numbers of the chosen place: on the home page in full, on
 * the map as one compact row. Data: GET /api/public/stats.
 */

// The places list may not come; then the numbers are the whole territory's.
const PLACES_WAIT_MS = 6000;
const STATS_RETRY_MS = 1500;

/**
 * The stats of the chosen territory and place; refetched when either changes.
 * `enabled: false` (a staff map) asks nothing.
 */
export function usePublicStats({ enabled = true } = {}) {
  const slug = useTerritorySlug();
  const { place, territories } = useCurrentPlace();
  const [waited, setWaited] = useState(false);
  const [state, setState] = useState({ key: '', stats: null, error: false });

  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), PLACES_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Wait for the places so the first numbers are already the chosen place's.
  const ready = territories.length > 0 || waited;
  const key = enabled && ready ? `${slug}|${place?.id ?? ''}` : '';

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const params = new URLSearchParams({ territory: slug });
    if (place?.id) params.set('place', place.id);
    let timer = null;
    const load = () =>
      fetch(`/api/public/stats?${params}`).then((res) =>
        res.ok ? res.json() : Promise.reject(new Error(String(res.status))),
      );
    // One more try after a short pause: a cold server may fail the first read.
    const retry = () =>
      new Promise((resolve) => {
        timer = window.setTimeout(resolve, STATS_RETRY_MS);
      }).then(() => (cancelled ? null : load()));
    load()
      .catch(retry)
      .then((stats) => {
        if (!cancelled && stats) setState({ key, stats, error: false });
      })
      .catch(() => {
        if (!cancelled) setState({ key, stats: null, error: true });
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, place?.id, slug]);

  const current = Boolean(key) && state.key === key;
  return {
    stats: current ? state.stats : null,
    error: current && state.error,
    loading: enabled && !current,
  };
}

function figures(stats) {
  return [
    { id: 'resolved', label: 'Решено', value: stats.resolved },
    { id: 'in_work', label: 'В работе', value: stats.in_work },
    {
      id: 'avg_days',
      label: 'Среднее время решения',
      value: stats.avg_days,
      // Nothing solved, no average: a dash, not «0,0».
      text: stats.resolved > 0 ? formatDays(stats.avg_days) : '—',
    },
    { id: 'overdue', label: 'Просрочено', value: stats.overdue, alert: stats.overdue > 0 },
  ].map((item) => ({
    ...item,
    text: item.text ?? String(item.value ?? 0),
    period: FIGURE_PERIOD[item.id],
    change: figureChange(stats, item.id),
  }));
}

const LABELS = ['Решено', 'В работе', 'Среднее время решения', 'Просрочено'];
const PERIODS = Object.values(FIGURE_PERIOD);
// A snapshot («сейчас») is compared with the state a month ago.
const SNAPSHOT = new Set([1, 3]);
const SHORT = ['Решено', 'В работе', 'Среднее время', 'Просрочено'];

export function StatsStrip({ stats, loading = false, error = false, compact = false }) {
  if (compact) return <CompactStrip stats={stats} loading={loading} error={error} />;

  if (error) {
    return (
      <p className="rounded-[16px] border border-city-border bg-white px-5 py-4 text-[14px] text-city-muted">
        Не удалось загрузить цифры. Обновите страницу позже.
      </p>
    );
  }

  const items = stats ? figures(stats) : null;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy={loading || undefined}>
      {LABELS.map((label, index) => {
        const item = items?.[index];
        return (
          <div
            key={label}
            className="flex min-h-[132px] flex-col rounded-[16px] border border-city-border bg-white p-4 sm:p-5"
          >
            <dt className="text-[14px] text-city-muted">{label}</dt>
            <dd
              className={`mt-2 text-[30px] font-semibold leading-none tabular-nums sm:text-[34px] ${
                item?.alert ? 'text-red-600' : 'text-city-text'
              }`}
            >
              {item ? (
                item.text
              ) : (
                <span className="block h-[30px] w-16 animate-pulse rounded-[8px] bg-city-surface2 sm:h-[34px]" />
              )}
            </dd>
            <dd className="mt-auto flex flex-wrap gap-x-2 pt-3 text-[13px] text-city-muted">
              <span>{PERIODS[index]}</span>
              {item?.change && (
                <span className="text-city-text">
                  {item.change}
                  {SNAPSHOT.has(index) && (
                    <span className="hidden text-city-muted sm:inline"> к прошлому месяцу</span>
                  )}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function CompactStrip({ stats, loading, error }) {
  if (error) {
    return (
      <p className="rounded-[16px] border border-city-border bg-white px-4 py-2.5 text-[13px] text-city-muted">
        Цифры сейчас недоступны.
      </p>
    );
  }
  const items = stats ? figures(stats) : null;
  return (
    <dl
      aria-busy={loading || undefined}
      className="flex items-stretch overflow-x-auto rounded-[16px] border border-city-border bg-white [scrollbar-width:none]"
    >
      {LABELS.map((label, index) => {
        const item = items?.[index];
        return (
          <div
            key={label}
            className="flex shrink-0 flex-col justify-center border-r border-city-border px-3 py-2 last:border-r-0 sm:px-4"
          >
            <dt className="whitespace-nowrap text-[12px] text-city-muted">
              {SHORT[index]} · {PERIODS[index].replace('за 30 дней', '30 дн.')}
            </dt>
            <dd className="flex items-baseline gap-1.5 whitespace-nowrap">
              {item ? (
                <span
                  className={`text-[17px] font-semibold tabular-nums ${item.alert ? 'text-red-600' : 'text-city-text'}`}
                >
                  {item.text}
                </span>
              ) : (
                <span className="my-[3px] block h-[20px] w-10 animate-pulse rounded-[6px] bg-city-surface2" />
              )}
              {item?.change && <span className="text-[12px] text-city-muted">{item.change}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
