'use client';

/**
 * Pieces of the situation center: big figures, plain panels, ranking tables
 * and the events feed. Everything here only shows; nothing can be changed.
 * The screen is in Russian for now (the Kazakh version comes later).
 */

const RU = 'ru-RU';

/** 1 день, 2 дня, 5 дней. */
export function plural(n, [one, few, many]) {
  const tens = Math.abs(n) % 100;
  const units = tens % 10;
  if (tens > 10 && tens < 20) return many;
  if (units === 1) return one;
  if (units >= 2 && units <= 4) return few;
  return many;
}

export function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(RU, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPercent(value) {
  return value === null || value === undefined ? '—' : `${formatNumber(value)}%`;
}

export function formatClock(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(RU, { hour: '2-digit', minute: '2-digit' });
}

/** Today: only the time; earlier: the date too. */
export function formatEventTime(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? formatClock(date)
    : `${date.toLocaleDateString(RU, { day: '2-digit', month: '2-digit' })} ${formatClock(date)}`;
}

/** "↑ 3" against the previous period; nothing when there is none to compare with. */
function Comparison({ figure, period }) {
  if (!figure || typeof figure !== 'object') return null;
  const { value, prev } = figure;
  if (!Number.isFinite(prev) || prev <= 0 || !Number.isFinite(value)) return null;
  const diff = value - prev;
  return (
    <span className="text-[13px] text-city-muted">
      <span className="font-semibold text-city-text">
        {diff === 0 ? 'без изменений' : `${diff > 0 ? '↑' : '↓'} ${formatNumber(Math.abs(diff))}`}
      </span>{' '}
      · {period}: {formatNumber(prev)}
    </span>
  );
}

export function KpiTile({ label, value, unit, note, figure, period, urgent = false }) {
  return (
    <div
      className={`flex min-w-0 flex-col justify-between rounded-[16px] border bg-white px-4 py-3 ${
        urgent ? 'border-rose-300' : 'border-city-border'
      }`}
    >
      <div className="line-clamp-2 min-h-[40px] text-[14px] leading-[20px] text-city-muted">
        {label}
      </div>
      <div
        className={`mt-1 text-[34px] font-semibold leading-none tracking-[-0.02em] tabular-nums 2xl:text-[44px] ${
          urgent ? 'text-rose-700' : 'text-city-text'
        }`}
      >
        {value}
        {unit && (
          <span className="ml-1.5 text-[18px] font-medium text-city-muted 2xl:text-[22px]">
            {unit}
          </span>
        )}
      </div>
      <div className="mt-1.5 min-h-[18px] leading-tight">
        {note ? (
          <span className="text-[13px] text-city-muted">{note}</span>
        ) : (
          <Comparison figure={figure} period={period} />
        )}
      </div>
    </div>
  );
}

export function Panel({ title, note, className = '', bodyClassName = '', children }) {
  return (
    <section
      className={`flex min-h-0 min-w-0 flex-col rounded-[16px] border border-city-border bg-white ${className}`}
    >
      <header className="flex items-baseline justify-between gap-2 border-b border-city-border px-4 py-2.5">
        <h2 className="text-[16px] font-semibold text-city-text">{title}</h2>
        {note && <span className="text-[12px] text-city-muted">{note}</span>}
      </header>
      <div className={`min-h-0 flex-1 overflow-auto ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function EmptyText({ children }) {
  return <p className="px-4 py-3 text-[15px] text-city-muted">{children}</p>;
}

/**
 * A ranking: the worst row first (the order comes from the server).
 * `columns`: [{key, label, align, render(row), urgent(row)}].
 */
export function RatingTable({ columns, rows, rowKey }) {
  if (!rows?.length) return <EmptyText>Нет данных</EmptyText>;
  return (
    <table className="w-full border-collapse text-left text-[14px]">
      <thead className="sticky top-0 bg-white">
        <tr className="border-b border-city-border text-[12px] text-city-muted">
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className={`whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 ${
                column.align === 'right' ? 'text-right' : ''
              }`}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)} className="border-b border-city-border last:border-b-0">
            {columns.map((column) => (
              <td
                key={column.key}
                className={`px-3 py-2 first:pl-4 last:pr-4 ${
                  column.align === 'right' ? 'text-right tabular-nums' : ''
                } ${
                  column.urgent?.(row)
                    ? 'font-semibold text-rose-700'
                    : column.main
                      ? 'font-medium text-city-text'
                      : 'text-city-text'
                } ${column.className ?? ''}`}
              >
                {column.render ? column.render(row) : row[column.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const EVENT_DOTS = {
  alert: 'bg-rose-600',
  done: 'bg-emerald-600',
  info: 'bg-slate-400',
};

export function EventList({ events }) {
  if (!events?.length) return <EmptyText>Событий пока нет</EmptyText>;
  const now = new Date();
  return (
    <ul className="divide-y divide-city-border">
      {events.map((event, index) => (
        <li key={`${event.at}-${index}`} className="flex items-start gap-3 px-4 py-2">
          <span
            aria-hidden="true"
            className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${EVENT_DOTS[event.kind] ?? EVENT_DOTS.info}`}
          />
          <span className="w-[86px] shrink-0 text-[13px] tabular-nums text-city-muted">
            {formatEventTime(event.at, now)}
          </span>
          <span className="min-w-0 flex-1 text-[14px] leading-snug text-city-text">
            {event.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One row of «Что горит сейчас». */
export function HotRow({ title, detail, badge, urgent }) {
  return (
    <li className="flex items-start gap-3 px-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold leading-snug text-city-text">{title}</span>
        {detail && (
          <span className="mt-0.5 block text-[13px] leading-snug text-city-muted">{detail}</span>
        )}
      </span>
      {badge && (
        <span
          className={`shrink-0 rounded-[10px] px-2.5 py-1 text-[13px] font-semibold ${
            urgent ? 'bg-rose-50 text-rose-700' : 'bg-gov-50 text-gov-700'
          }`}
        >
          {badge}
        </span>
      )}
    </li>
  );
}
