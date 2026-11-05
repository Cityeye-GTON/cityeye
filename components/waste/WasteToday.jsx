'use client';

import { useCallback } from 'react';
import { getWasteSummary } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { useI18n } from '../../lib/i18n/useI18n';
import { describeTaskDeadline, isStatusStale, sortTasksForWork } from '../../lib/waste/rules';
import { useDirectionNav } from '../directions/DirectionNav';
import { TelegramLinkCard } from '../directions/TelegramLinkCard';
import { TodayList, TodayRow, TodayTile } from '../directions/TodayParts';

const SUMMARY_DAYS = 30;
const TOP_TASKS = 5;
const TOP_SITES = 3;

/** What needs doing now, worked out from the deadlines and statuses. */
export default function WasteToday({ direction, data }) {
  const { lang, t } = useI18n();
  const { goTo } = useDirectionNav();

  const fetcher = useCallback(
    () => getWasteSummary(direction.slug, SUMMARY_DAYS, lang),
    [direction.slug, lang],
  );
  const summary = useCachedQuery(`summary:${direction.slug}:${SUMMARY_DAYS}:${lang}`, fetcher).data;

  const sitesById = new Map(data.sites.map((site) => [site.id, site]));
  const active = data.tasks.filter((task) => task.status !== 'done');
  const overdue = active.filter((task) => describeTaskDeadline(task).overdue);
  const review = active.filter((task) => task.status === 'needs_review');
  const stale = data.sites.filter((site) => !site.status_at || isStatusStale(site, data.settings));
  const nextTasks = sortTasksForWork(active).slice(0, TOP_TASKS);
  const repeating = (summary?.sites ?? []).filter((row) => row.overflows > 0).slice(0, TOP_SITES);

  const unassigned = active.filter((task) => !task.assignee_id);
  const openTasks = (filter) => goTo('tasks', { search: `?filter=${filter}` });

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 p-4">
      <h1 className="text-[24px] font-bold text-city-text">{t('today.title')}</h1>
      <TelegramLinkCard />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <TodayTile
          label={t('today.overdue')}
          value={overdue.length}
          urgent={overdue.length > 0}
          onClick={() => openTasks('overdue')}
        />
        <TodayTile
          label={t('today.review')}
          value={review.length}
          urgent={review.length > 0}
          onClick={() => openTasks('review')}
        />
        <TodayTile
          label={t('today.active')}
          value={active.length}
          onClick={() => openTasks('active')}
        />
        <TodayTile
          label={t('today.unassigned')}
          value={unassigned.length}
          onClick={() => openTasks('unassigned')}
        />
        <TodayTile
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
