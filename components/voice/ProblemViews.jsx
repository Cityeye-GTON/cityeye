'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight, Search } from 'lucide-react';
import {
  addVoiceProblemUpdate,
  getProblemAppeals,
  resolveVoiceProblem,
} from '../../lib/client/api';
import { uploadPhoto } from '../../lib/client/photoUpload';
import { useI18n } from '../../lib/i18n/useI18n';
import { PhotoPicker } from '../ui/PhotoPicker';
import {
  BUTTON_DANGER,
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  Dialog,
  Drawer,
  EmptyNote,
  FIELD,
  PageHeader,
  Pill,
  Tabs,
} from '../ui/kit';
import { InstructionForm, INSTRUCTING_ROLES } from './InstructionForm';
import { DismissForm, DISMISSING_ROLES } from './DismissForm';
import { useDirectionNav } from '../directions/DirectionNav';
import { OverdueHistory } from '../directions/OverdueHistory';

/**
 * A district problem everywhere it appears: a short row in a list, and the
 * details in a drawer with tabs. Actions open in a dialog only when pressed,
 * so no form sits open on the screen.
 */

const STAFF_ROLES = ['operator', 'service', 'akimat'];
export const RESOLVING_ROLES = ['service', 'akimat'];
// Who may read appeal texts: staff and the leadership.
export const READING_ROLES = [...STAFF_ROLES, 'leader'];

export function formatDate(value) {
  return new Date(value).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatDateTime(value) {
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ErrorText({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-2 text-[13px] text-rose-700">
      {children}
    </p>
  );
}

export function ProblemStatus({ problem }) {
  const { t } = useI18n();
  if (problem.status === 'resolved') {
    return (
      <span className="flex items-center gap-1 text-[13px] font-medium text-emerald-700">
        <CheckCircle2 size={14} aria-hidden="true" />
        {t('voice.closedOn', { date: formatDate(problem.resolved_at) })}
      </span>
    );
  }
  const { overdue } = problem;
  return (
    <span
      className={`flex items-center gap-1 text-[13px] font-medium ${overdue ? 'text-rose-700' : 'text-city-text'}`}
    >
      {overdue && <AlertTriangle size={14} aria-hidden="true" />}
      {t(overdue ? 'voice.overdueOn' : 'voice.dueOn', { date: formatDate(problem.due_at) })}
      {problem.in_progress_at && (
        <span className="ml-1 rounded-full bg-gov-50 px-2 py-0.5 text-[12px] font-medium text-gov-700">
          {t('problem.inProgress')}
        </span>
      )}
    </span>
  );
}

export function ResolveForm({ problem, roleId, onDone }) {
  const { t, errorText } = useI18n();
  const [note, setNote] = useState('');
  // Optional photo «после»: sent only with «Закрыть», shown to residents.
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function resolve() {
    setBusy(true);
    setError(null);
    try {
      const afterPhotoUrl = photo ? await uploadPhoto(photo, { prefix: 'after' }) : null;
      await resolveVoiceProblem(problem.id, note, roleId, afterPhotoUrl);
      await onDone();
    } catch (resolveError) {
      setError(errorText(resolveError, 'resolve.failed'));
      setBusy(false);
    }
  }

  async function addUpdate() {
    setBusy(true);
    setError(null);
    try {
      await addVoiceProblemUpdate(problem.id, note, roleId);
      setNote('');
      await onDone();
    } catch (updateError) {
      setError(errorText(updateError, 'problem.updateFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <label className="block text-[13px] text-city-muted">
        {t('resolve.note')}
        <textarea
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="mt-1 w-full rounded-lg border border-city-border p-2 text-[13px] text-city-text"
        />
      </label>
      <div className="mt-2">
        <PhotoPicker file={photo} onChange={setPhoto} label={t('resolve.afterPhoto')} />
        <p className="mt-1 text-[12px] text-city-muted">{t('resolve.afterPhotoHint')}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || (Boolean(problem.in_progress_at) && !note.trim())}
          onClick={addUpdate}
          className="min-h-12 rounded-lg border border-city-border bg-white px-4 py-2 text-[14px] font-semibold text-city-text disabled:opacity-50"
        >
          {problem.in_progress_at ? t('problem.addComment') : t('problem.take')}
        </button>
        <button
          type="button"
          disabled={busy || !note.trim()}
          onClick={resolve}
          className="min-h-12 rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {t('resolve.close')}
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function ProblemUpdates({ problem }) {
  const { t } = useI18n();
  if (!problem.updates?.length) return null;
  return (
    <ul className="mt-2 border-l-2 border-city-border pl-3">
      {problem.updates.map((update) => (
        <li key={update.id} className="py-1 text-[13px]">
          <span className="block text-[12px] text-city-muted">
            {formatDateTime(update.created_at)}
            {update.started ? ` · ${t('problem.taken')}` : ''}
          </span>
          {update.note && <span className="block text-city-text">{update.note}</span>}
        </li>
      ))}
    </ul>
  );
}

export function ProblemAppeals({ problem, roleId, startOpen = false }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ items: null, failed: false });

  useEffect(() => {
    if (!startOpen) return undefined;
    let cancelled = false;
    getProblemAppeals(problem.id, roleId)
      .then((items) => {
        if (!cancelled) setState({ items, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ items: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [startOpen, problem.id, roleId]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next) return;
    try {
      setState({ items: await getProblemAppeals(problem.id, roleId), failed: false });
    } catch {
      setState({ items: null, failed: true });
    }
  }

  return (
    <div className="mt-2">
      {!startOpen && (
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="inline-flex min-h-11 items-center text-[13px] font-medium text-gov-700 underline underline-offset-2"
        >
          {t('problem.showAppeals', { n: problem.appeal_count })}
        </button>
      )}
      {(open || startOpen) && state.failed && <ErrorText>{t('problem.appealsFailed')}</ErrorText>}
      {(open || startOpen) && !state.items && !state.failed && (
        <div className="mt-1 h-16 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
      )}
      {(open || startOpen) && state.items && (
        <ul className="mt-1 divide-y divide-city-border">
          {state.items.map((appeal) => (
            <li key={appeal.id} className="py-2 text-[13px]">
              <span className="block text-[12px] text-city-muted">
                {formatDateTime(appeal.created_at)} · {t(`source.${appeal.source}`)}
              </span>
              {appeal.address && <span className="block text-city-text">{appeal.address}</span>}
              {appeal.body && <span className="block text-city-muted">{appeal.body}</span>}
              {appeal.photo_url && (
                <a
                  href={appeal.photo_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 block w-fit overflow-hidden rounded-md border border-city-border"
                >
                  <img
                    src={appeal.photo_url}
                    alt=""
                    loading="lazy"
                    className="h-24 w-32 object-cover"
                  />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProblemCard({ problem, roleId, onDone }) {
  const { t } = useI18n();
  return (
    <article className="rounded-xl border border-city-border bg-white p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-city-text">
        {problem.topicName}
        {problem.is_demo && (
          <span className="rounded-full border border-dashed border-city-border-hover px-2 py-0.5 text-[11px] font-medium text-city-muted">
            {t('voice.demoBadge')}
          </span>
        )}
      </h3>
      <div className="mt-0.5 text-[13px] text-city-muted">
        {problem.districtName ?? t('voice.noDistrict')} ·{' '}
        {t('voice.appealsCount', { n: problem.appeal_count })}
      </div>
      <div className="mt-1 text-[13px] text-city-text">
        {t('voice.responsible', { name: problem.serviceName })}
      </div>
      <div className="mt-1">
        <ProblemStatus problem={problem} />
      </div>
      {problem.resolution_note && (
        <p className="mt-2 rounded-lg bg-city-surface2 px-3 py-2 text-[13px] text-city-text">
          {problem.resolution_note}
        </p>
      )}
      {problem.ratings && (
        <p
          className={`mt-2 text-[13px] ${problem.ratings.unsolved > 0 ? 'font-semibold text-rose-700' : 'text-city-muted'}`}
        >
          {t('problem.ratings', { yes: problem.ratings.solved, no: problem.ratings.unsolved })}
        </p>
      )}
      <ProblemUpdates problem={problem} />
      {READING_ROLES.includes(roleId) && <ProblemAppeals problem={problem} roleId={roleId} />}
      <InstructionForm problem={problem} roleId={roleId} onDone={onDone} />
      {problem.status === 'open' && RESOLVING_ROLES.includes(roleId) && (
        <ResolveForm problem={problem} roleId={roleId} onDone={onDone} />
      )}
      <DismissForm problem={problem} roleId={roleId} onDone={onDone} />
    </article>
  );
}

const TEXT = {
  ru: {
    stageOverdue: 'Срок прошёл',
    stageWork: 'В работе',
    stageNew: 'Новая',
    stageResolved: 'Решена',
    stageDismissed: 'Отклонена',
    due: 'до {date}',
    tabOverview: 'Обзор',
    tabAppeals: 'Обращения',
    tabProgress: 'Ход работ',
    noProgress: 'Пока нет записей.',
    instruct: 'Дать поручение',
    work: 'Отметить ход работ',
    dismiss: 'Отклонить',
    district: 'Район',
    service: 'Ответственный',
    appeals: 'Обращений',
    supports: 'Поддержали',
    deadline: 'Срок',
    result: 'Результат',
    ratings: 'Оценки жителей',
    title: 'Проблемы',
    all: 'Все',
    search: 'Поиск по теме, району или службе',
    nothing: 'Ничего не найдено.',
    demo: 'Пример',
  },
  kk: {
    stageOverdue: 'Мерзімі өтті',
    stageWork: 'Жұмыста',
    stageNew: 'Жаңа',
    stageResolved: 'Шешілді',
    stageDismissed: 'Қабылданбады',
    due: '{date} дейін',
    tabOverview: 'Шолу',
    tabAppeals: 'Өтініштер',
    tabProgress: 'Жұмыс барысы',
    noProgress: 'Әзірге жазба жоқ.',
    instruct: 'Тапсырма беру',
    work: 'Жұмыс барысын белгілеу',
    dismiss: 'Қабылдамау',
    district: 'Аудан',
    service: 'Жауапты',
    appeals: 'Өтініш',
    supports: 'Қолдағандар',
    deadline: 'Мерзім',
    result: 'Нәтиже',
    ratings: 'Тұрғындар бағасы',
    title: 'Мәселелер',
    all: 'Барлығы',
    search: 'Тақырып, аудан немесе қызмет бойынша іздеу',
    nothing: 'Ештеңе табылмады.',
    demo: 'Мысал',
  },
};

function useText() {
  const { lang } = useI18n();
  return (key, params) => {
    const template = TEXT[lang]?.[key] ?? TEXT.ru[key];
    return params ? template.replace(/\{(\w+)\}/g, (_, name) => String(params[name])) : template;
  };
}

/** Where a problem stands, as one word and a colour. */
export function problemStageOf(problem) {
  if (problem.status === 'resolved') return { id: 'resolved', tone: 'green', key: 'stageResolved' };
  if (problem.status === 'dismissed')
    return { id: 'dismissed', tone: 'grey', key: 'stageDismissed' };
  if (problem.overdue) return { id: 'overdue', tone: 'red', key: 'stageOverdue' };
  if (problem.in_progress_at) return { id: 'work', tone: 'amber', key: 'stageWork' };
  return { id: 'new', tone: 'blue', key: 'stageNew' };
}

function Fact({ label, children }) {
  return (
    <div className="flex justify-between gap-4 border-b border-city-border py-2 text-[14px] last:border-b-0">
      <span className="text-city-muted">{label}</span>
      <span className="text-right text-city-text">{children}</span>
    </div>
  );
}

/** The details of one problem, with its actions as buttons at the bottom. */
export function ProblemDrawer({ problem, roleId, open, onClose, onDone }) {
  const text = useText();
  const nav = useDirectionNav();
  const { t } = useI18n();
  const [tab, setTab] = useState('overview');
  const [action, setAction] = useState(null);
  const stage = problemStageOf(problem);
  const isOpen = problem.status === 'open';
  const done = async () => {
    setAction(null);
    await onDone?.();
  };

  const actions = isOpen
    ? [
        INSTRUCTING_ROLES.includes(roleId) && { id: 'instruct', className: BUTTON_PRIMARY },
        RESOLVING_ROLES.includes(roleId) && {
          id: 'work',
          className: INSTRUCTING_ROLES.includes(roleId) ? BUTTON_SECONDARY : BUTTON_PRIMARY,
        },
        DISMISSING_ROLES.includes(roleId) && { id: 'dismiss', className: BUTTON_DANGER },
      ].filter(Boolean)
    : [];

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title={problem.topicName}
        subtitle={`${problem.districtName ?? t('voice.noDistrict')} · ${text('appeals').toLowerCase()}: ${problem.appeal_count}`}
        footer={
          actions.length > 0
            ? actions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAction(item.id)}
                  className={item.className}
                >
                  {text(item.id)}
                </button>
              ))
            : null
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={stage.tone}>{text(stage.key)}</Pill>
          {problem.is_demo && <Pill>{text('demo')}</Pill>}
        </div>
        <div className="mt-3">
          <Tabs
            label={problem.topicName}
            value={tab}
            onChange={setTab}
            items={[
              { id: 'overview', label: text('tabOverview') },
              ...(READING_ROLES.includes(roleId)
                ? [{ id: 'appeals', label: text('tabAppeals'), count: problem.appeal_count }]
                : []),
              { id: 'progress', label: text('tabProgress'), count: problem.updates?.length ?? 0 },
            ]}
          />
        </div>
        <div className="mt-3">
          {tab === 'overview' && (
            <div>
              <Fact label={text('district')}>{problem.districtName ?? t('voice.noDistrict')}</Fact>
              <Fact label={text('service')}>{problem.serviceName}</Fact>
              <Fact label={text('appeals')}>{problem.appeal_count}</Fact>
              <Fact label={text('supports')}>{problem.support_count ?? 0}</Fact>
              <Fact label={text('deadline')}>
                <ProblemStatus problem={problem} />
              </Fact>
              <OverdueHistory
                slug={nav?.slug}
                entity="voice_problem"
                id={problem.id}
                roleId={roleId}
                escalatedAt={problem.escalated_at}
                formatTime={formatDateTime}
              />
              {problem.resolution_note && (
                <Fact label={text('result')}>{problem.resolution_note}</Fact>
              )}
              {problem.status === 'resolved' && problem.after_photo_url && (
                <Fact label={t('task.after')}>
                  <a href={problem.after_photo_url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={problem.after_photo_url}
                      alt={t('task.after')}
                      className="ml-auto h-24 w-32 rounded-lg border border-city-border object-cover"
                    />
                  </a>
                </Fact>
              )}
              {problem.ratings && (
                <Fact label={text('ratings')}>
                  {t('problem.ratings', {
                    yes: problem.ratings.solved,
                    no: problem.ratings.unsolved,
                  })}
                </Fact>
              )}
            </div>
          )}
          {tab === 'appeals' && <ProblemAppeals problem={problem} roleId={roleId} startOpen />}
          {tab === 'progress' &&
            (problem.updates?.length ? (
              <ProblemUpdates problem={problem} />
            ) : (
              <p className="text-[14px] text-city-muted">{text('noProgress')}</p>
            ))}
        </div>
      </Drawer>

      <Dialog open={action === 'instruct'} title={text('instruct')} onClose={() => setAction(null)}>
        <InstructionForm problem={problem} roleId={roleId} onDone={done} bare />
      </Dialog>
      <Dialog open={action === 'work'} title={text('work')} onClose={() => setAction(null)}>
        <ResolveForm problem={problem} roleId={roleId} onDone={done} />
      </Dialog>
      <Dialog open={action === 'dismiss'} title={text('dismiss')} onClose={() => setAction(null)}>
        <DismissForm
          problem={problem}
          roleId={roleId}
          onDone={done}
          startOpen
          onCancel={() => setAction(null)}
        />
      </Dialog>
    </>
  );
}

/** One problem as a row: topic, place, status. Opens its drawer. */
export function ProblemItem({ problem, roleId, onDone }) {
  const text = useText();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const stage = problemStageOf(problem);
  return (
    <li className="border-b border-city-border last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-city-surface2"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium text-city-text">
            {problem.topicName}
          </span>
          <span className="block truncate text-[13px] text-city-muted">
            {problem.districtName ?? t('voice.noDistrict')} · {problem.serviceName} ·{' '}
            {problem.appeal_count} · {text('supports')}: {problem.support_count ?? 0}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <Pill tone={stage.tone}>{text(stage.key)}</Pill>
          {problem.status === 'open' && (
            <span className="text-[12px] text-city-muted">
              {text('due', { date: formatDate(problem.due_at) })}
            </span>
          )}
        </span>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-city-subtle" />
      </button>
      <ProblemDrawer
        problem={problem}
        roleId={roleId}
        open={open}
        onClose={() => setOpen(false)}
        onDone={onDone}
      />
    </li>
  );
}

export function ProblemList({ problems, roleId, onDone, empty }) {
  if (problems.length === 0) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <ul className="overflow-hidden rounded-lg border border-city-border bg-white">
      {problems.map((problem) => (
        <ProblemItem key={problem.id} problem={problem} roleId={roleId} onDone={onDone} />
      ))}
    </ul>
  );
}

const STAGE_TABS = ['overdue', 'work', 'new', 'resolved', 'all'];
const STAGE_TAB_KEYS = {
  overdue: 'stageOverdue',
  work: 'stageWork',
  new: 'stageNew',
  resolved: 'stageResolved',
  all: 'all',
};

/** Every problem, by stage, with a search. The one list staff work from. */
export function ProblemsScreen({ overview, roleId, refresh, actions }) {
  const text = useText();
  const [query, setQuery] = useState('');
  const problems = overview.problems;
  const counts = useMemo(() => {
    const result = { all: problems.length };
    for (const problem of problems) {
      const id = problemStageOf(problem).id;
      result[id] = (result[id] ?? 0) + 1;
    }
    return result;
  }, [problems]);
  const [tab, setTab] = useState(() => (counts.overdue ? 'overdue' : 'all'));

  const needle = query.trim().toLowerCase();
  const shown = problems
    .filter((problem) => tab === 'all' || problemStageOf(problem).id === tab)
    .filter(
      (problem) =>
        !needle ||
        [problem.topicName, problem.districtName, problem.serviceName]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes(needle)),
    )
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 p-4 lg:px-8 lg:py-6">
      <PageHeader title={text('title')} actions={actions}>
        <div className="flex flex-col gap-3">
          <Tabs
            label={text('title')}
            value={tab}
            onChange={setTab}
            items={STAGE_TABS.map((id) => ({
              id,
              label: text(STAGE_TAB_KEYS[id]),
              count: counts[id] ?? 0,
              urgent: id === 'overdue',
            }))}
          />
          <label className="relative block max-w-[420px]">
            <span className="sr-only">{text('search')}</span>
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-city-subtle"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={text('search')}
              className={`${FIELD} !mt-0 pl-9`}
            />
          </label>
        </div>
      </PageHeader>
      <ProblemList problems={shown} roleId={roleId} onDone={refresh} empty={text('nothing')} />
    </div>
  );
}
