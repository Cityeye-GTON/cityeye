'use client';

import { useCallback } from 'react';
import { AlertTriangle, Camera, ClipboardList, Clock, UserX } from 'lucide-react';
import { getWasteForecast, getWasteSummary } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { useI18n } from '../../lib/i18n/useI18n';
import { daysUntil, findPeakWeekday, forecastWhenKey, usualDays } from '../../lib/waste/forecast';
import { describeTaskDeadline, isStatusStale, sortTasksForWork } from '../../lib/waste/rules';
import { useDirectionNav } from '../directions/DirectionNav';
import { TelegramLinkCard } from '../directions/TelegramLinkCard';
import { TodayList, TodayRow, TodayTile } from '../directions/TodayParts';

const SUMMARY_DAYS = 30;
const TOP_TASKS = 5;
const TOP_SITES = 3;
const TOP_FORECASTS = 5;
const FORECAST_DAYS = 2;

/** What needs doing now, worked out from the deadlines and statuses. */
export default function WasteToday({ direction, data, roleId }) {
  const { lang, t } = useI18n();
  const { goTo } = useDirectionNav();

  const fetcher = useCallback(
    () => getWasteSummary(direction.slug, SUMMARY_DAYS, lang, roleId),
    [direction.slug, lang, roleId],
  );
  const summary = useCachedQuery(
    `summary:${direction.slug}:${roleId}:${SUMMARY_DAYS}:${lang}`,
    fetcher,
  ).data;

  const forecastFetcher = useCallback(
    () => getWasteForecast(direction.slug, roleId),
    [direction.slug, roleId],
  );
  const forecast = useCachedQuery(`forecast:${direction.slug}:${roleId}`, forecastFetcher, {
    staleMs: 300_000,
  }).data;

  const sitesById = new Map(data.sites.map((site) => [site.id, site]));
  const active = data.tasks.filter((task) => task.status !== 'done');
  const overdue = active.filter((task) => describeTaskDeadline(task).overdue);
  const review = active.filter((task) => task.status === 'needs_review');
  const stale = data.sites.filter((site) => !site.status_at || isStatusStale(site, data.settings));
  const nextTasks = sortTasksForWork(active).slice(0, TOP_TASKS);
  const repeating = (summary?.sites ?? []).filter((row) => row.overflows > 0).slice(0, TOP_SITES);

  const unassigned = active.filter((task) => !task.assignee_id);
  const expected = (forecast?.sites ?? []).filter(
    (row) => daysUntil(row.predicted_at) <= FORECAST_DAYS && sitesById.has(row.site_id),
  );
  const risks = (forecast?.risks ?? []).filter((row) => sitesById.has(row.site_id));
  const noHistory = forecast
    ? data.sites.filter((site) => site.current_status !== 'overflowing').length -
      forecast.sites.length
    : 0;
  const peak = findPeakWeekday(summary?.weekdays);
  // The leadership has no task list; its deadline board is on the overview.
  const openTasks = (filter) =>
    roleId === 'leader' ? goTo('summary') : goTo('tasks', { search: `?filter=${filter}` });

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('today.title')}
      </h1>
      <TelegramLinkCard />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <TodayTile
          icon={AlertTriangle}
          label={t('today.overdue')}
          value={overdue.length}
          urgent={overdue.length > 0}
          onClick={() => openTasks('overdue')}
        />
        <TodayTile
          icon={Camera}
          label={t('today.review')}
          value={review.length}
          urgent={review.length > 0}
          onClick={() => openTasks('review')}
        />
        <TodayTile
          icon={ClipboardList}
          label={t('today.active')}
          value={active.length}
          onClick={() => openTasks('active')}
        />
        <TodayTile
          icon={UserX}
          label={t('today.unassigned')}
          value={unassigned.length}
          onClick={() => openTasks('unassigned')}
        />
        <TodayTile
          icon={Clock}
          label={t('today.stale')}
          value={stale.length}
          onClick={() => goTo('map', { search: '?status=stale' })}
        />
      </div>

      <TodayList title={t('today.firstTasks')} empty={t('today.noTasks')}>
        {nextTasks.map((task) => {
          const deadline = describeTaskDeadline(task, undefined, lang);
          const site = sitesById.get(task.site_id);
          const isReview = task.status === 'needs_review';
          return (
            <TodayRow
              key={task.id}
              title={site?.address ?? '—'}
              detail={isReview ? t('today.waitsDecision') : deadline.text}
              urgent={deadline.overdue}
              onClick={() =>
                openTasks(isReview ? 'review' : deadline.overdue ? 'overdue' : 'active')
              }
            />
          );
        })}
      </TodayList>

      {forecast && (
        <TodayList
          title={t('forecast.title')}
          note={t('forecast.note', { n: Math.max(0, noHistory) })}
          empty={t('forecast.none')}
        >
          {expected.slice(0, TOP_FORECASTS).map((row) => {
            const site = sitesById.get(row.site_id);
            return (
              <TodayRow
                key={row.site_id}
                title={site.address}
                detail={`${t(forecastWhenKey(row.predicted_at))} · ${t('forecast.usual', {
                  days: usualDays(row.interval_hours),
                  n: row.samples,
                })}${row.steady ? '' : ` · ${t('forecast.rough')}`}`}
                onClick={() => goTo('map', { search: `?site=${row.site_id}` })}
              />
            );
          })}
        </TodayList>
      )}

      {risks.length > 0 && (
        <TodayList title={t('forecast.risks')} note={t('forecast.risksNote')}>
          {risks.slice(0, TOP_FORECASTS).map((row) => (
            <TodayRow
              key={row.task_id}
              title={sitesById.get(row.site_id).address}
              detail={t('forecast.usualReaction', { n: Math.round(row.usual_hours) })}
              urgent
              onClick={() => openTasks('active')}
            />
          ))}
        </TodayList>
      )}

      {peak && (
        <p className="rounded-xl border border-city-border bg-white p-4 text-[14px] text-city-text">
          {t('forecast.peak', { day: peak.label })}
        </p>
      )}

      {repeating.length > 0 && (
        <TodayList
          title={t('today.repeating', { n: SUMMARY_DAYS })}
          note={t('today.repeatingNote')}
        >
          {repeating.map((row) => (
            <TodayRow
              key={row.id}
              title={row.address}
              detail={t('today.overflows', { n: row.overflows })}
              onClick={() => goTo('map', { search: `?site=${row.id}` })}
            />
          ))}
        </TodayList>
      )}
    </div>
  );
}
