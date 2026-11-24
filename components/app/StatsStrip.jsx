'use client';

import { useEffect, useState } from 'react';
import { useCurrentPlace, useTerritorySlug } from '../../lib/client/territory';
import { changeText, formatDays } from '../../lib/client/statsFormat';

/**
 * The four 30-day numbers of the chosen place: on the home page in full, on
 * the map as one compact row. Data: GET /api/public/stats.
 */

// The places list may not come; then the numbers are the whole territory's.
const PLACES_WAIT_MS = 6000;

/** The stats of the chosen territory and place; refetched when either changes. */
export function usePublicStats() {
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
  const key = ready ? `${slug}|${place?.id ?? ''}` : '';

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const params = new URLSearchParams({ territory: slug });
    if (place?.id) params.set('place', place.id);
    fetch(`/api/public/stats?${params}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((stats) => {
        if (!cancelled) setState({ key, stats, error: false });
      })
      .catch(() => {
        if (!cancelled) setState({ key, stats: null, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [key, place?.id, slug]);

  const current = state.key === key;
  return {
    stats: current ? state.stats : null,
    error: current && state.error,
    loading: !current,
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
    change: changeText(item.value, stats.prev?.[item.id]),
  }));
}

const LABELS = ['Решено', 'В работе', 'Среднее время решения', 'Просрочено'];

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
            <dd className="mt-auto pt-3 text-[13px] text-city-muted">
              за 30 дней
              {item?.change && <span className="ml-2 text-city-text">{item.change}</span>}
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
      aria-label="За 30 дней"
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
              {index === 2 ? 'Среднее время' : label}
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
      <div className="flex shrink-0 items-center whitespace-nowrap px-3 text-[12px] text-city-muted sm:px-4">
        за 30 дней
      </div>
    </dl>
  );
}
