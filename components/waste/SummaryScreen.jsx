'use client';

import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, CircleHelp, Download } from 'lucide-react';
import { getWasteSummary } from '../../lib/client/api';
import {
  buildSummarySheets,
  DEFAULT_PERIOD_DAYS,
  formatKpiValue,
  kpiVerdict,
  PERIOD_OPTIONS,
} from '../../lib/waste/summary';

function verdictStyle(met) {
  if (met === null) return { Icon: CircleHelp, className: 'text-city-muted' };
  return met
    ? { Icon: CircleCheck, className: 'text-emerald-700' }
    : { Icon: CircleAlert, className: 'text-rose-700' };
}

function KpiTile({ kpi }) {
  const { Icon, className } = verdictStyle(kpi.met);
  return (
    <div className="rounded-xl border border-city-border bg-white p-4">
      <div className="text-[13px] text-city-muted">{kpi.label}</div>
      <div className="mt-1 text-[28px] font-bold leading-tight tracking-[-0.02em] text-city-text">
        {formatKpiValue(kpi)}
      </div>
      <div className={`mt-1 flex items-center gap-1 text-[13px] font-medium ${className}`}>
        <Icon size={15} aria-hidden="true" />
        {kpiVerdict(kpi)}
        <span className="font-normal text-city-muted">· {kpi.target}</span>
      </div>
      <div className="mt-1 text-[12px] text-city-muted">{kpi.detail}</div>
    </div>
  );
}

function WeekdayBars({ weekdays }) {
  const max = Math.max(...weekdays.map((day) => day.count));
  if (max === 0) {
    return <p className="mt-2 text-[14px] text-city-muted">За этот период переполнений не было.</p>;
  }

  return (
    <ul className="mt-3 flex flex-col gap-1.5">
      {weekdays.map((day) => (
        <li key={day.id} className="grid grid-cols-[96px_1fr_32px] items-center gap-2 text-[13px]">
          <span className="text-city-muted">{day.label}</span>
          <span className="h-3 overflow-hidden rounded-sm bg-city-surface2">
            {day.count > 0 && (
              <span
                className="block h-full rounded-r bg-slate-700"
                style={{ width: `${(day.count / max) * 100}%` }}
              />
            )}
          </span>
          <span className="text-right font-medium text-city-text">{day.count}</span>
        </li>
      ))}
    </ul>
  );
}

function SiteTable({ sites }) {
  if (sites.length === 0) {
    return <p className="mt-2 text-[14px] text-city-muted">За этот период обращений не было.</p>;
  }

  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-[13px]">
        <thead className="text-city-muted">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Площадка
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              Переполнений
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              Повторных обращений
            </th>
            <th scope="col" className="py-1.5 pl-3 text-right font-medium">
              Заданий
            </th>
          </tr>
        </thead>
        <tbody>
          {sites.map((row) => (
            <tr key={row.id} className="border-t border-city-border text-city-text">
              <td className="py-1.5 pr-3">
                <span className="text-city-muted">{row.code}</span> {row.address}
              </td>
              <td className="px-3 py-1.5 text-right">{row.overflows}</td>
              <td className="px-3 py-1.5 text-right">{row.repeats}</td>
              <td className="py-1.5 pl-3 text-right">{row.tasks}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SummaryScreen({ direction }) {
  const [days, setDays] = useState(DEFAULT_PERIOD_DAYS);
  const [state, setState] = useState({ summary: null, error: false });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const load = useCallback(async () => {
    try {
      const summary = await getWasteSummary(direction.slug, days);
      setState({ summary, error: false });
    } catch {
      setState({ summary: null, error: true });
    }
  }, [direction.slug, days]);

  useEffect(() => {
    // Runs when the period changes; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function exportExcel() {
    setExporting(true);
    setExportError(false);
    try {
      const { default: writeExcelFile } = await import('write-excel-file/browser');
      const sheets = buildSummarySheets(state.summary, {
        periodDays: state.summary.days,
        directionName: `${direction.name} · ${direction.region}`,
      });
      await writeExcelFile(sheets).toFile(`svodka-${direction.slug}-${state.summary.days}d.xlsx`);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  }

  const { summary, error } = state;
  const shown = summary?.days === days ? summary : null;

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[20px] font-bold text-city-text">Сводка для ЖКХ</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label="Период" className="flex gap-1">
            {PERIOD_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={`min-h-9 rounded-full px-3 py-1.5 text-[13px] ${
                  days === option
                    ? 'bg-slate-900 text-white'
                    : 'border border-city-border bg-white text-city-muted hover:text-city-text'
                }`}
              >
                {option} дней
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!shown || exporting}
            onClick={exportExcel}
            className="flex min-h-9 items-center gap-1.5 rounded-full border border-city-border bg-white px-3 py-1.5 text-[13px] font-medium text-city-text disabled:opacity-50"
          >
            <Download size={14} aria-hidden="true" />
            {exporting ? 'Готовим…' : 'Excel'}
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-[13px] text-rose-700">
          Не удалось создать файл.
        </p>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-city-border bg-white p-4 text-[14px]">
          Не удалось построить сводку.{' '}
          <button type="button" onClick={load} className="underline underline-offset-2">
            Повторить
          </button>
        </div>
      )}

      {!error && !shown && (
        <div className="grid gap-3 sm:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((key) => (
            <div
              key={key}
              className="h-[132px] animate-pulse rounded-xl border border-city-border bg-white"
            />
          ))}
        </div>
      )}

      {shown && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {shown.kpis.map((kpi) => (
              <KpiTile key={kpi.id} kpi={kpi} />
            ))}
          </div>
          <section className="rounded-xl border border-city-border bg-white p-4">
            <h2 className="text-[14px] font-semibold text-city-text">
              Переполнения по дням недели
            </h2>
            <WeekdayBars weekdays={shown.weekdays} />
          </section>
          <section className="rounded-xl border border-city-border bg-white p-4">
            <h2 className="text-[14px] font-semibold text-city-text">Площадки с обращениями</h2>
            <p className="mt-0.5 text-[12px] text-city-muted">
              Самые частые переполнения сверху. Повторное — каждое обращение о заполненной или
              переполненной площадке после первого за период.
            </p>
            <SiteTable sites={shown.sites} />
          </section>
        </>
      )}
    </div>
  );
}
