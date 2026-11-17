'use client';

import { useCallback } from 'react';
import { getVoiceForecast } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { useI18n } from '../../lib/i18n/useI18n';
import { describeGrowth } from '../../lib/voice/analytics';
import { useDirectionNav } from '../directions/DirectionNav';
import { TelegramLinkCard } from '../directions/TelegramLinkCard';
import { TodayList, TodayRow, TodayTile } from '../directions/TodayParts';

const TOP_PROBLEMS = 5;
const TOP_TOPICS = 3;

function formatDate(value) {
  return new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

/** What needs doing now in a district: deadlines first, then what's growing. */
export default function VoiceToday({ direction, overview, days }) {
  const { lang, t, localized } = useI18n();
  const { goTo } = useDirectionNav();

  const open = overview.problems
    .filter((problem) => problem.status === 'open')
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  const overdue = open.filter((problem) => problem.overdue);
  const growing = overview.analytics.topics
    .filter((topic) => topic.growth > 0 || (topic.previous === 0 && topic.current > 0))
    .sort((a, b) => b.current - a.current)
    .slice(0, TOP_TOPICS);

  const topicName = (id) =>
    localized(overview.topics.find((topic) => topic.id === id) ?? {}, 'name') ?? '—';
  const districtName = (id) => {
    const district = overview.districts.find((item) => item.id === id);
    return district ? localized(district, 'name') : t('voice.noDistrict');
  };
  const fetcher = useCallback(() => getVoiceForecast(direction.slug), [direction.slug]);
  const forecast = useCachedQuery(`voice-forecast:${direction.slug}`, fetcher, {
    staleMs: 300_000,
  }).data;
  const near = forecast?.nearSystemic ?? [];
  const trends = forecast?.trends ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('today.title')}
      </h1>
      <TelegramLinkCard />

      <div className="grid grid-cols-3 gap-3">
        <TodayTile
          label={t('today.overdueProblems')}
          value={overdue.length}
          urgent={overdue.length > 0}
          onClick={() => goTo('topics')}
        />
        <TodayTile
          label={t('today.openProblems')}
          value={open.length}
          onClick={() => goTo('topics')}
        />
        <TodayTile
          label={t('today.appeals', { n: days })}
          value={overview.analytics.total}
          onClick={() => goTo('appeals')}
        />
      </div>

      <TodayList title={t('today.firstProblems')} empty={t('today.noProblems')}>
        {open.slice(0, TOP_PROBLEMS).map((problem) => (
          <TodayRow
            key={problem.id}
            title={problem.topicName}
            detail={[
              problem.districtName ?? t('voice.noDistrict'),
              problem.serviceName,
              ...(problem.in_progress_at ? [t('problem.inProgress')] : []),
              t(problem.overdue ? 'voice.overdueOn' : 'voice.dueOn', {
                date: formatDate(problem.due_at),
              }),
            ].join(' · ')}
            urgent={problem.overdue}
            onClick={() => goTo('topics')}
          />
        ))}
      </TodayList>

      {near.length > 0 && (
        <TodayList title={t('forecast.near')} note={t('forecast.nearNote')}>
          {near.map((row) => (
            <TodayRow
              key={`${row.topic_id}:${row.district_id}`}
              title={topicName(row.topic_id)}
              detail={`${districtName(row.district_id)} · ${t('forecast.nearCount', {
                n: row.appeals,
                needed: row.needed,
              })}`}
              onClick={() => goTo('appeals')}
            />
          ))}
        </TodayList>
      )}

      {trends.length > 0 && (
        <TodayList title={t('forecast.trends')} note={t('forecast.trendsNote')}>
          {trends.map((row) => (
            <TodayRow
              key={row.topic_id}
              title={topicName(row.topic_id)}
              detail={`${row.two_weeks_ago} → ${row.last_week} → ${row.this_week}`}
              onClick={() => goTo('topics')}
            />
          ))}
        </TodayList>
      )}

      {growing.length > 0 && (
        <TodayList title={t('today.growing')} note={t('today.growingNote', { n: days })}>
          {growing.map((topic) => (
            <TodayRow
              key={topic.id}
              title={localized(topic, 'name')}
              detail={`${t('voice.appealsCount', { n: topic.current })} · ${describeGrowth(topic, lang)}`}
              onClick={() => goTo('topics')}
            />
          ))}
        </TodayList>
      )}
    </div>
  );
}
