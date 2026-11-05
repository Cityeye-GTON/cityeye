'use client';

import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, CircleHelp, Download } from 'lucide-react';
import { getWasteSummary } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';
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
  const { lang } = useI18n();
  return (
    <div className="rounded-xl border border-city-border bg-white p-4">
      <div className="text-[13px] text-city-muted">{kpi.label}</div>
      <div className="mt-1 text-[28px] font-bold leading-tight tracking-[-0.02em] text-city-text">
        {formatKpiValue(kpi, lang)}
      </div>
      <div className={`mt-1 flex items-center gap-1 text-[13px] font-medium ${className}`}>
        <Icon size={15} aria-hidden="true" />
        {kpiVerdict(kpi, lang)}
        <span className="font-normal text-city-muted">· {kpi.target}</span>
      </div>
      <div className="mt-1 text-[12px] text-city-muted">{kpi.detail}</div>
    </div>
  );
}

function WeekdayBars({ weekdays }) {
  const { t } = useI18n();
  const max = Math.max(...weekdays.map((day) => day.count));
  if (max === 0) {
    return <p className="mt-2 text-[14px] text-city-muted">{t('summary.noOverflows')}</p>;
  }

  return (
    <ul className="mt-3 flex flex-col gap-1.5">
      {weekdays.map((day) => (
        <li key={day.id} className="grid grid-cols-[96px_1fr_32px] items-center gap-2 text-[13px]">
          <span className="text-city-muted">{day.label}</span>
          <span className="h-3 overflow-hidden rounded-sm bg-city-surface2">
            {day.count > 0 && (
              <span
                className="block h-full rounded-r bg-gov-600"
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
  const { t } = useI18n();
  if (sites.length === 0) {
    return <p className="mt-2 text-[14px] text-city-muted">{t('summary.noReports')}</p>;
  }

  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="text-city-muted">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              {t('summary.colSite')}
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              {t('summary.colOverflows')}
            </th>
            <th scope="col" className="px-3 py-1.5 text-right font-medium">
              {t('summary.colRepeats')}
            </th>
            <th scope="col" className="py-1.5 pl-3 text-right font-medium">
              {t('summary.colTasks')}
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
  const { lang, t, localized } = useI18n();
  const [days, setDays] = useState(DEFAULT_PERIOD_DAYS);
  const [state, setState] = useState({ summary: null, error: false });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const load = useCallback(async () => {
    try {
      const summary = await getWasteSummary(direction.slug, days, lang);
      setState({ summary, error: false });
    } catch {
      setState({ summary: null, error: true });
    }
  }, [direction.slug, days, lang]);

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
        directionName: `${localized(direction, 'name')} · ${localized(direction, 'region')}`,
        lang,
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-[24px] font-bold text-city-text">{t('summary.title')}</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label={t('voice.period')} className="flex gap-1">
            {PERIOD_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={`min-h-11 rounded-full px-3 py-1.5 text-[13px] ${
                  days === option
                    ? 'bg-gov-600 text-white'
                    : 'border border-city-border bg-white text-city-muted hover:text-city-text'
                }`}
              >
                {t('voice.days', { n: option })}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!shown || exporting}
            onClick={exportExcel}
            className="flex min-h-11 items-center gap-1.5 rounded-full border border-city-border bg-white px-3 py-1.5 text-[13px] font-medium text-city-text disabled:opacity-50"
          >
            <Download size={14} aria-hidden="true" />
            {exporting ? t('summary.preparing') : 'Excel'}
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-[13px] text-rose-700">
          {t('summary.exportFailed')}
        </p>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-city-border bg-white p-4 text-[14px]">
          {t('summary.failed')}{' '}
          <button type="button" onClick={load} className="underline underline-offset-2">
            {t('common.retry')}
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
              {t('summary.weekdaysTitle')}
            </h2>
            <WeekdayBars weekdays={shown.weekdays} />
          </section>
          <section className="rounded-xl border border-city-border bg-white p-4">
            <h2 className="text-[14px] font-semibold text-city-text">{t('summary.sitesTitle')}</h2>
            <p className="mt-0.5 text-[12px] text-city-muted">{t('summary.sitesNote')}</p>
            <SiteTable sites={shown.sites} />
          </section>
        </>
      )}
    </div>
  );
}
