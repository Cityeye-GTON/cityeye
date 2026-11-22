'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, MapPin, Plus, Search, UserRound } from 'lucide-react';
import { getResidentAppeals } from '../../../lib/client/api';
import { FoldSection } from '../../ui/Fold';
import { useI18n } from '../../../lib/i18n/useI18n';
import { useDirectionNav } from '../../directions/DirectionNav';
import {
  formatDay,
  importMineHash,
  mineLink,
  problemStage,
  publicText,
  readMyAppeals,
  STAGE_STYLE,
  topicLook,
} from './publicText';

const STAGE_FILTERS = [
  { id: 'all', key: 'filterAll' },
  { id: 'overdue', key: 'filterOverdue' },
  { id: 'work', key: 'filterWork' },
  { id: 'new', key: 'filterNew' },
  { id: 'resolved', key: 'filterResolved' },
];

function StageChip({ stage }) {
  const { lang } = useI18n();
  const style = STAGE_STYLE[stage];
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${style.className}`}
    >
      {publicText(lang, style.key)}
    </span>
  );
}

function DemoChip() {
  const { lang } = useI18n();
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-dashed border-city-border-hover px-2 py-0.5 text-[11px] font-medium text-city-muted">
      {publicText(lang, 'demoBadge')}
    </span>
  );
}

function TopicBadge({ topic, size = 44 }) {
  const look = topicLook(topic);
  const Icon = look.icon;
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full border"
      style={{
        width: size,
        height: size,
        color: look.color,
        borderColor: `${look.color}40`,
        background: `${look.color}12`,
      }}
    >
      <Icon size={Math.round(size * 0.45)} />
    </span>
  );
}

/** One problem from the first appeals to the result, as a resident follows it. */
export function ProblemStory({ problem, compact = false }) {
  const { lang } = useI18n();
  const text = (key, params) => publicText(lang, key, params);
  const stage = problemStage(problem);
  const updates = problem.updates ?? [];

  return (
    <article className="flex gap-3">
      <TopicBadge topic={problem.topic} size={compact ? 40 : 44} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2 pr-8 sm:pr-0">
          <div className="min-w-0">
            <h3 className="text-[16px] font-semibold leading-snug text-city-text">
              {problem.topicName}
            </h3>
            <p className="mt-0.5 flex items-center gap-1 text-[13px] text-city-muted">
              <MapPin size={13} aria-hidden="true" />
              {problem.districtName ?? text('noDistrict')} ·{' '}
              {text('appeals', { n: problem.appeal_count })}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <StageChip stage={stage} />
            {problem.is_demo && <DemoChip />}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {problem.serviceName && (
            <p className="flex items-center gap-1 text-city-text">
              <UserRound size={13} aria-hidden="true" className="text-city-muted" />
              {text('responsible', { name: problem.serviceName })}
            </p>
          )}
          <p className={stage === 'overdue' ? 'font-semibold text-rose-700' : 'text-city-muted'}>
            {stage === 'resolved'
              ? text('resolvedOn', { date: formatDay(problem.resolved_at, lang) })
              : text('due', { date: formatDay(problem.due_at, lang) })}
          </p>
        </div>

        {updates.length > 0 && (
          <div className="mt-3">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-city-muted">
              {text('progress')}
            </p>
            <ol className="mt-1 border-l-2 border-gov-100 pl-3">
              {(compact ? updates.slice(0, 2) : updates).map((update) => (
                <li key={update.id} className="relative py-1 text-[13px]">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[19px] top-2.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-gov-600"
                  />
                  <span className="block text-[12px] text-city-muted">
                    {formatDay(update.created_at, lang)}
                  </span>
                  {update.note && <span className="block text-city-text">{update.note}</span>}
                </li>
              ))}
            </ol>
          </div>
        )}

        {problem.resolution_note && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
            <p className="flex items-center gap-1 text-[12px] font-semibold text-emerald-800">
              <CheckCircle2 size={13} aria-hidden="true" />
              {text('result')}
            </p>
            <p className="mt-0.5 text-[13px] text-city-text">{problem.resolution_note}</p>
          </div>
        )}

        {problem.ratings && (
          <p className="mt-2 text-[12px] text-city-muted">
            {text('ratings', { yes: problem.ratings.solved, no: problem.ratings.unsolved })}
          </p>
        )}
      </div>
    </article>
  );
}

function StatTile({ label, value, tone = 'text-city-text' }) {
  return (
    <div className="rounded-card border border-city-border bg-white px-4 py-3">
      <p className="text-[12px] text-city-muted">{label}</p>
      <p className={`mt-0.5 text-[26px] font-semibold leading-none tabular-nums ${tone}`}>
        {value}
      </p>
    </div>
  );
}

/** Topics by appeals in the period: one hue, the value written next to each bar. */
function TopicBars({ overview }) {
  const { lang, localized } = useI18n();
  const rows = overview.analytics.topics.filter((row) => row.current > 0).slice(0, 7);
  const max = Math.max(1, ...rows.map((row) => row.current));
  if (rows.length === 0) return null;

  return (
    <FoldSection
      title={publicText(lang, 'topTopics')}
      subtitle={publicText(lang, 'period', { days: overview.days })}
      storageKey="feed-topics"
    >
      <ul className="mt-3 flex flex-col gap-2.5">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate text-city-text">{localized(row, 'name')}</span>
              <span className="tabular-nums font-semibold text-city-text">{row.current}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-city-surface2">
              <div
                className="h-2 rounded-full bg-gov-600"
                style={{ width: `${(row.current / max) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </FoldSection>
  );
}

/** The appeals sent from this browser, and where each one is now. */
function MyAppeals({ direction, overview }) {
  const { lang, localized } = useI18n();
  const text = (key, params) => publicText(lang, key, params);
  const [state, setState] = useState({ items: null, failed: false });
  const [restored, setRestored] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const added = importMineHash(direction.slug);
    const ids = readMyAppeals(direction.slug);
    let cancelled = false;
    const request =
      ids.length === 0 ? Promise.resolve({ items: [] }) : getResidentAppeals(direction.slug, ids);
    request
      .then(({ items }) => {
        if (cancelled) return;
        if (added > 0) setRestored(added);
        const order = new Map(ids.map((id, index) => [id, index]));
        const now = Date.now();
        setState({
          items: [...items]
            .sort((a, b) => order.get(a.id) - order.get(b.id))
            .map((item) => ({
              ...item,
              problem: item.problem && {
                ...item.problem,
                overdue: item.problem.status === 'open' && Date.parse(item.problem.due_at) < now,
              },
            })),
          failed: false,
        });
      })
      .catch(() => {
        if (!cancelled) setState({ items: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
    // The overview changes after a new appeal; read the statuses again then.
  }, [direction.slug, overview]);

  const topics = new Map(overview.topics.map((topic) => [topic.id, topic]));

  return (
    <FoldSection id="mine" title={text('mine')} storageKey="feed-mine" className="scroll-mt-20">
      {restored > 0 && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {text('mineRestored', { n: restored })}
        </p>
      )}
      {state.failed && <p className="mt-2 text-[13px] text-rose-700">{text('mineFailed')}</p>}
      {!state.items && !state.failed && (
        <div className="mt-2 h-12 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
      )}
      {state.items?.length === 0 && (
        <p className="mt-1 text-[13px] text-city-muted">{text('mineEmpty')}</p>
      )}
      {state.items?.length > 0 && (
        <ul className="mt-2 divide-y divide-city-border">
          {state.items.map((item) => {
            const topic = topics.get(item.topic_id);
            const { problem } = item;
            return (
              <li key={item.id} className="flex items-start gap-3 py-2.5">
                <TopicBadge topic={topic} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-city-text">
                    {localized(topic, 'name')}
                  </p>
                  <p className="text-[12px] text-city-muted">
                    {text('sentOn', { date: formatDay(item.created_at, lang) })}
                  </p>
                  {problem ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-city-muted">
                      <StageChip stage={problemStage(problem)} />
                      {text('appeals', { n: problem.appeal_count })}
                    </div>
                  ) : (
                    <p className="mt-1 text-[12px] text-city-muted">{text('mineWaiting')}</p>
                  )}
                  {problem?.resolution_note && (
                    <p className="mt-1 text-[13px] text-city-text">{problem.resolution_note}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {state.items?.length > 0 && (
        <div className="mt-3 border-t border-city-border pt-3">
          <button
            type="button"
            onClick={() => {
              const link = mineLink(
                window.location.origin,
                direction.slug,
                readMyAppeals(direction.slug),
              );
              if (!navigator.clipboard) {
                window.prompt(text('mineLink'), link);
                return;
              }
              navigator.clipboard
                .writeText(link)
                .then(() => setCopied(true))
                .catch(() => window.prompt(text('mineLink'), link));
            }}
            className="min-h-10 rounded-md border border-city-border bg-white px-3 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover hover:bg-city-surface2"
          >
            {copied ? text('mineLinkCopied') : text('mineLink')}
          </button>
          <p className="mt-1.5 text-[12px] text-city-muted">{text('mineLinkHint')}</p>
        </div>
      )}
    </FoldSection>
  );
}

function HowItWorks() {
  const { lang } = useI18n();
  const steps = ['how1', 'how2', 'how3', 'how4'];
  return (
    <FoldSection title={publicText(lang, 'howTitle')} storageKey="feed-how">
      <ol className="mt-2 flex flex-col gap-2">
        {steps.map((key, index) => (
          <li key={key} className="flex items-start gap-2.5 text-[13px] text-city-text">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gov-600 text-[12px] font-semibold text-white">
              {index + 1}
            </span>
            <span className="pt-0.5">{publicText(lang, key)}</span>
          </li>
        ))}
      </ol>
    </FoldSection>
  );
}

/** A labelled row of filter buttons; one is chosen at a time. */
function FilterGroup({ label, children }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-start"
    >
      <span className="w-16 shrink-0 text-[13px] font-semibold text-city-text sm:pt-2.5">
        {label}
      </span>
      <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] sm:flex-wrap">
        {children}
      </div>
    </div>
  );
}

function FilterChip({ active, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-[13px] font-medium ${
        active
          ? 'border-gov-600 bg-gov-600 text-white'
          : 'border-city-border-hover bg-white text-city-text hover:border-gov-600 hover:text-gov-700'
      }`}
    >
      {children}
    </button>
  );
}

export default function PublicFeed({ direction, overview }) {
  const { lang, localized } = useI18n();
  const { onLinkClick } = useDirectionNav();
  const text = (key, params) => publicText(lang, key, params);
  const [stage, setStage] = useState('all');
  const [topicId, setTopicId] = useState('all');
  const [search, setSearch] = useState('');

  const stages = useMemo(
    () => overview.problems.map((problem) => problemStage(problem)),
    [overview.problems],
  );
  const counts = stages.reduce((acc, item) => ({ ...acc, [item]: (acc[item] ?? 0) + 1 }), {});

  const needle = search.trim().toLowerCase();
  const shown = overview.problems.filter((problem, index) => {
    if (stage !== 'all' && stages[index] !== stage) return false;
    if (topicId !== 'all' && problem.topic_id !== topicId) return false;
    if (!needle) return true;
    return [problem.topicName, problem.districtName, problem.serviceName]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(needle));
  });
  const topicsWithProblems = overview.topics.filter((topic) =>
    overview.problems.some((problem) => problem.topic_id === topic.id),
  );

  return (
    <div className="mx-auto w-full max-w-[1180px] px-3 pb-24 pt-5 sm:px-5 sm:pt-8">
      <section className="rounded-card border border-city-border bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-[720px]">
            <h1 className="flex flex-wrap items-baseline gap-x-3 text-[26px] font-semibold tracking-[-0.02em] text-city-text">
              {text('feedTitle')}
              <span className="text-[13px] font-medium text-city-muted">
                {text('appeals', { n: overview.analytics.total })}
              </span>
            </h1>
            <p className="mt-1 text-[14px] leading-6 text-city-muted">{text('feedLead')}</p>
          </div>
          <Link
            href={`/d/${direction.slug}/report`}
            prefetch={false}
            onClick={(event) => onLinkClick(event, 'report')}
            className="hidden min-h-12 items-center gap-2 rounded-lg bg-gov-600 px-5 text-[14px] font-semibold text-white hover:bg-gov-700 sm:flex"
          >
            <Plus size={18} aria-hidden="true" />
            {text('newAppeal')}
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile label={text('statAppeals')} value={overview.analytics.total} />
          <StatTile
            label={text('statOpen')}
            value={(counts.new ?? 0) + (counts.work ?? 0) + (counts.overdue ?? 0)}
          />
          <StatTile
            label={text('statOverdue')}
            value={counts.overdue ?? 0}
            tone={counts.overdue ? 'text-rose-700' : 'text-city-text'}
          />
          <StatTile
            label={text('statResolved')}
            value={counts.resolved ?? 0}
            tone="text-emerald-700"
          />
        </div>

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-city-border pt-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <label className="block text-[13px] font-semibold text-city-text">
            {text('searchLabel')}
            <span className="relative mt-1.5 block">
              <Search
                size={16}
                aria-hidden="true"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-city-muted"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={text('search')}
                className="min-h-11 w-full rounded-md border border-city-border-hover bg-white pl-9 pr-3 text-[14px] text-city-text"
              />
            </span>
          </label>

          <div className="flex min-w-0 flex-col gap-3">
            <FilterGroup label={text('statusLabel')}>
              {STAGE_FILTERS.map(({ id, key }) => (
                <FilterChip key={id} active={stage === id} onClick={() => setStage(id)}>
                  {text(key)}
                  {id !== 'all' && (
                    <span className="tabular-nums opacity-70">{counts[id] ?? 0}</span>
                  )}
                </FilterChip>
              ))}
            </FilterGroup>
            <FilterGroup label={text('topicLabel')}>
              <FilterChip active={topicId === 'all'} onClick={() => setTopicId('all')}>
                {text('allTopics')}
              </FilterChip>
              {topicsWithProblems.map((topic) => (
                <FilterChip
                  key={topic.id}
                  active={topicId === topic.id}
                  onClick={() => setTopicId(topic.id)}
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full"
                    style={{ background: topicLook(topic).color }}
                  />
                  {localized(topic, 'name')}
                </FilterChip>
              ))}
            </FilterGroup>
          </div>
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-3">
          {shown.length === 0 && (
            <p className="rounded-card border border-dashed border-city-border p-6 text-center text-[14px] text-city-muted">
              {text('nothing')}
            </p>
          )}
          {shown.map((problem) => (
            <div
              key={problem.id}
              className="rounded-card border border-city-border bg-white p-4 sm:p-5"
            >
              <ProblemStory problem={problem} />
            </div>
          ))}
        </div>
        <aside className="flex flex-col gap-4">
          <MyAppeals direction={direction} overview={overview} />
          <TopicBars overview={overview} />
          <HowItWorks />
        </aside>
      </div>
    </div>
  );
}
