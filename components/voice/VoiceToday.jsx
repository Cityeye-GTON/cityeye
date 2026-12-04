'use client';

import { useCallback, useState } from 'react';
import { AlertTriangle, FolderOpen, MessagesSquare } from 'lucide-react';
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

const SERVICE_KEY = (slug) => `cityeye_my_service:${slug}`;

const SERVICE_TEXT = {
  ru: {
    label: 'Моя служба',
    all: 'Все службы',
    hint: 'Выбор запоминается на этом устройстве. Ниже — проблемы вашей службы, сначала самые срочные.',
    title: 'Проблемы моей службы',
    empty: 'У службы сейчас нет открытых проблем.',
  },
  kk: {
    label: 'Менің қызметім',
    all: 'Барлық қызмет',
    hint: 'Таңдау осы құрылғыда сақталады. Төменде қызметіңіздің мәселелері, алдымен ең шұғылдары.',
    title: 'Қызметімнің мәселелері',
    empty: 'Қызметте қазір ашық мәселе жоқ.',
  },
};

function readMyService(slug) {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(SERVICE_KEY(slug)) ?? '';
}

/**
 * What needs doing now in a district: deadlines first, then what's growing.
 * A service picks itself once and sees its own problems in full, with the
 * actions on them; this is a view for convenience, not a limit on access.
 */
export default function VoiceToday({
  direction,
  overview,
  days,
  roleId,
  renderProblems,
  topicReview,
}) {
  const { lang, t, localized } = useI18n();
  const { goTo } = useDirectionNav();
  const isService = roleId === 'service';
  // Where a number leads: the problem list, or the overview for the leadership.
  const listScreen = roleId === 'leader' ? 'dashboard' : 'topics';
  const [myService, setMyService] = useState(() => readMyService(direction.slug));
  const serviceText = (key) => SERVICE_TEXT[lang]?.[key] ?? SERVICE_TEXT.ru[key];
  const ownService =
    isService && overview.services.some((service) => service.id === myService) ? myService : '';

  const open = overview.problems
    .filter((problem) => problem.status === 'open')
    .filter((problem) => !ownService || problem.service_id === ownService)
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
  const fetcher = useCallback(
    () => getVoiceForecast(direction.slug, roleId),
    [direction.slug, roleId],
  );
  const forecast = useCachedQuery(`voice-forecast:${direction.slug}:${roleId}`, fetcher, {
    staleMs: 300_000,
  }).data;
  const near = forecast?.nearSystemic ?? [];
  const trends = forecast?.trends ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('today.title')}
      </h1>
      <TelegramLinkCard />
      {topicReview}

      {isService && (
        <div className="rounded-xl border border-city-border bg-white p-4">
          <label className="block text-[13px] font-medium text-city-text">
            {serviceText('label')}
            <select
              value={ownService}
              onChange={(event) => {
                setMyService(event.target.value);
                window.localStorage.setItem(SERVICE_KEY(direction.slug), event.target.value);
              }}
              className="mt-1 block min-h-11 w-full max-w-[420px] rounded-md border border-city-border bg-white px-2 text-[14px] text-city-text"
            >
              <option value="">{serviceText('all')}</option>
              {overview.services.map((service) => (
                <option key={service.id} value={service.id}>
                  {localized(service, 'name')}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1.5 text-[12px] text-city-muted">{serviceText('hint')}</p>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <TodayTile
          icon={AlertTriangle}
          label={t('today.overdueProblems')}
          value={overdue.length}
          urgent={overdue.length > 0}
          onClick={() => goTo(listScreen)}
        />
        <TodayTile
          icon={FolderOpen}
          label={t('today.openProblems')}
          value={open.length}
          onClick={() => goTo(listScreen)}
        />
        <TodayTile
          icon={MessagesSquare}
          label={t('today.appeals', { n: days })}
          value={overview.analytics.total}
          onClick={() => goTo(listScreen)}
        />
      </div>

      {renderProblems ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-[16px] font-semibold text-city-text">
            {ownService ? serviceText('title') : t('today.firstProblems')}{' '}
            <span className="text-city-muted">{open.length}</span>
          </h2>
          {open.length === 0 ? (
            <p className="rounded-xl border border-city-border bg-white p-4 text-[14px] text-city-muted">
              {ownService ? serviceText('empty') : t('today.noProblems')}
            </p>
          ) : (
            renderProblems(ownService ? open : open.slice(0, TOP_PROBLEMS))
          )}
        </section>
      ) : (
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
              onClick={() => goTo(listScreen)}
            />
          ))}
        </TodayList>
      )}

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
              onClick={() => goTo(listScreen)}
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
              onClick={() => goTo(listScreen)}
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
              onClick={() => goTo(listScreen)}
            />
          ))}
        </TodayList>
      )}
    </div>
  );
}
