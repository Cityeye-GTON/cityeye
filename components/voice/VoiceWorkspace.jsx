'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapLegend } from '../ui/Fold';
import dynamic from 'next/dynamic';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  addVoiceProblemUpdate,
  createVoiceAppeal,
  getProblemAppeals,
  getVoiceAppeals,
  getVoiceOverview,
  importVoiceAppeals,
  resolveVoiceProblem,
} from '../../lib/client/api';
import { VoiceInput } from '../VoiceInput';
import { MapPanel } from '../ui/MapPanel';
import { KeepAlive } from '../directions/KeepAlive';
import { RuleSettingsForm } from '../directions/RuleSettingsForm';
import { MembersPanel } from '../directions/MembersPanel';
import { TelegramPanel } from '../directions/TelegramPanel';
import { VoiceDirectories } from './VoiceDirectories';
import VoiceToday from './VoiceToday';
import { InstructionForm } from './InstructionForm';
import { DismissForm } from './DismissForm';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { getDirectionModule } from '../../lib/directions/modules';
import { useI18n } from '../../lib/i18n/useI18n';
import { announceDirectionDataChanged } from '../directions/useOverdueCount';
import { describeGrowth } from '../../lib/voice/analytics';
import { rateServices } from '../../lib/waste/ratings';
import { rowsToAppeals } from '../../lib/voice/importRows';
import { parseCsv } from '../../lib/waste/importRows';

const VoiceMap = dynamic(() => import('./VoiceMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-city-surface2" />,
});

// Charts are heavy: load them only when the dashboard is opened.
const VoiceDashboard = dynamic(() => import('./VoiceDashboard'), {
  ssr: false,
  loading: () => <div className="m-5 h-96 animate-pulse rounded-xl bg-city-surface2" />,
});

const STAFF_ROLES = ['operator', 'service', 'akimat'];
const RESOLVING_ROLES = ['service', 'akimat'];
// Who may read appeal texts: staff and the leadership.
const READING_ROLES = [...STAFF_ROLES, 'leader'];
const PERIOD_OPTIONS = [7, 30, 90];
const DEFAULT_DAYS = 30;

function formatDate(value) {
  return new Date(value).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateTime(value) {
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ErrorText({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-2 text-[13px] text-rose-700">
      {children}
    </p>
  );
}

function ProblemStatus({ problem }) {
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

function ResolveForm({ problem, roleId, onDone }) {
  const { t, errorText } = useI18n();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function resolve() {
    setBusy(true);
    setError(null);
    try {
      await resolveVoiceProblem(problem.id, note, roleId);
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
      <div className="mt-1 flex flex-wrap gap-2">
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

function ProblemUpdates({ problem }) {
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

function ProblemAppeals({ problem, roleId }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ items: null, failed: false });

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
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="inline-flex min-h-11 items-center text-[13px] font-medium text-gov-700 underline underline-offset-2"
      >
        {t('problem.showAppeals', { n: problem.appeal_count })}
      </button>
      {open && state.failed && <ErrorText>{t('problem.appealsFailed')}</ErrorText>}
      {open && !state.items && !state.failed && (
        <div className="mt-1 h-16 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
      )}
      {open && state.items && (
        <ul className="mt-1 divide-y divide-city-border">
          {state.items.map((appeal) => (
            <li key={appeal.id} className="py-2 text-[13px]">
              <span className="block text-[12px] text-city-muted">
                {formatDateTime(appeal.created_at)} · {t(`source.${appeal.source}`)}
              </span>
              {appeal.address && <span className="block text-city-text">{appeal.address}</span>}
              {appeal.body && <span className="block text-city-muted">{appeal.body}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProblemCard({ problem, roleId, onDone }) {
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

function MapScreen({ direction, overview, roleId, refresh }) {
  const [selectedId, setSelectedId] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const { t } = useI18n();
  const open = overview.problems.filter((problem) => problem.status === 'open');
  const selected = overview.problems.find((problem) => problem.id === selectedId);
  const shown = selected ? [selected] : open;

  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <div className="relative min-h-[420px] flex-1 overflow-hidden">
        <div className="absolute inset-0">
          <VoiceMap
            center={[direction.map_lat, direction.map_lng]}
            zoom={direction.map_zoom}
            problems={overview.problems}
            cells={overview.cells}
            onSelect={(problemId) => {
              setSelectedId(problemId);
              setPanelOpen(true);
            }}
          />
        </div>
        <MapLegend storageKey="voice-legend">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-red-600" />
            {t('voice.legendProblem')}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-slate-400" />
            {t('voice.legendClosed')}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-gov-600/40" />
            {t('voice.legendCells')}
          </li>
        </MapLegend>
      </div>
      <MapPanel
        title={selected ? selected.topicName : t('voice.openCount', { n: open.length })}
        open={panelOpen}
        onToggle={() => setPanelOpen((value) => !value)}
      >
        {selected && (
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="min-h-11 text-[13px] text-city-muted underline underline-offset-2"
          >
            {t('voice.showAll')}
          </button>
        )}
        <div className="mt-1 flex flex-col gap-3">
          {shown.length === 0 ? (
            <p className="text-[14px] text-city-muted">
              {t('voice.noProblems', {
                min: overview.settings.systemic_min_reports,
                days: overview.settings.systemic_window_days,
              })}
            </p>
          ) : (
            shown.map((problem) => (
              <ProblemCard key={problem.id} problem={problem} roleId={roleId} onDone={refresh} />
            ))
          )}
        </div>
      </MapPanel>
    </div>
  );
}

function AppealForm({ direction, overview, roleId, onDone }) {
  // Operators often enter several appeals on one topic in a row.
  const [topicId, setTopicId] = useState(
    () => window.localStorage.getItem(`cityeye_last_topic:${direction.slug}`) ?? '',
  );
  const [address, setAddress] = useState('');
  const [body, setBody] = useState('');
  const [point, setPoint] = useState(null);
  const [usedVoice, setUsedVoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const { t, localized, errorText } = useI18n();
  const savedDistrict = overview.districts.find((item) => item.name === result?.district);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await createVoiceAppeal(
        direction.slug,
        {
          source: usedVoice ? 'voice' : 'manual',
          appeal: { topic_id: topicId, address, body, lat: point?.lat, lng: point?.lng },
        },
        roleId,
      );
      setResult(response);
      window.localStorage.setItem(`cityeye_last_topic:${direction.slug}`, topicId);
      setAddress('');
      setBody('');
      setPoint(null);
      setUsedVoice(false);
    } catch (submitError) {
      setError(errorText(submitError, 'common.saveFailed'));
      return;
    } finally {
      setBusy(false);
    }
    // Saved. Refreshing the lists is separate, so the form is ready right away.
    onDone();
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('appeal.title')}</h2>
      <label className="mt-3 block text-[13px] text-city-muted">
        {t('appeal.topic')}
        <select
          required
          value={topicId}
          onChange={(event) => setTopicId(event.target.value)}
          className="mt-1 w-full rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
        >
          <option value="">{t('appeal.chooseTopic')}</option>
          {overview.topics
            .filter((topic) => topic.is_active)
            .map((topic) => (
              <option key={topic.id} value={topic.id}>
                {localized(topic, 'name')}
              </option>
            ))}
        </select>
      </label>
      <label className="mt-3 block text-[13px] text-city-muted">
        {t('appeal.address')}
        <input
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder={t('appeal.addressExample')}
          className="mt-1 w-full rounded-lg border border-city-border p-2 text-[14px] text-city-text"
        />
      </label>
      <div className="mt-3 text-[13px] text-city-muted">
        {point
          ? t('appeal.pointPicked', { lat: point.lat.toFixed(4), lng: point.lng.toFixed(4) })
          : t('appeal.pointHint')}
      </div>
      <div className="mt-1 h-[280px] overflow-hidden rounded-lg border border-city-border">
        <VoiceMap
          center={[direction.map_lat, direction.map_lng]}
          zoom={direction.map_zoom}
          picked={point}
          onPick={setPoint}
        />
      </div>
      <p className="mt-1 text-[12px] text-city-muted">{t('appeal.pointHelp')}</p>
      <div className="mt-3 flex items-center justify-between gap-2">
        <label htmlFor="appeal-body" className="text-[13px] text-city-muted">
          {t('appeal.body')}
        </label>
        <VoiceInput
          onTranscript={(text) => {
            setBody((previous) => (previous ? `${previous} ${text}` : text));
            setUsedVoice(true);
          }}
        />
      </div>
      <textarea
        id="appeal-body"
        rows={3}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        className="mt-1 w-full rounded-lg border border-city-border p-2 text-[14px] text-city-text"
      />
      <p className="mt-1 text-[12px] text-city-muted">{t('appeal.privacy')}</p>
      <button
        type="submit"
        disabled={busy || !topicId}
        className="mt-3 min-h-12 rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
      >
        {busy ? t('common.saving') : t('appeal.save')}
      </button>
      <ErrorText>{error}</ErrorText>
      {result && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('appeal.saved', {
            district: savedDistrict ? localized(savedDistrict, 'name') : t('appeal.noDistrict'),
          })}
          {result.problem_created ? ` ${t('appeal.newProblem')}` : ''}
          {!result.problem_created && result.problem_id ? ` ${t('appeal.joined')}` : ''}
        </p>
      )}
    </form>
  );
}

function ImportPanel({ direction, overview, roleId, onDone }) {
  const { lang, t, errorText } = useI18n();
  const inputRef = useRef(null);
  const [parsed, setParsed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function readFile(file) {
    setParsed(null);
    setResult(null);
    setError(null);
    if (!file) return;
    try {
      setParsed(rowsToAppeals(parseCsv(await file.text()), overview.topics, lang));
    } catch {
      setError(t('import.csvReadFailed'));
    }
  }

  async function runImport() {
    setBusy(true);
    setError(null);
    try {
      setResult(await importVoiceAppeals(direction.slug, parsed.appeals, roleId));
      setParsed(null);
      if (inputRef.current) inputRef.current.value = '';
    } catch (importError) {
      setError(errorText(importError, 'import.failed'));
      return;
    } finally {
      setBusy(false);
    }
    onDone();
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('import.csvTitle')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('import.csvHelp')}</p>
      <input
        ref={inputRef}
        type="file"
        aria-label={t('import.csvFile')}
        accept=".csv"
        onChange={(event) => readFile(event.target.files?.[0])}
        className="mt-3 block w-full max-w-full text-[13px]"
      />
      {parsed && (
        <div className="mt-3 text-[13px]">
          <div className="text-city-text">{t('import.ready', { n: parsed.appeals.length })}</div>
          {parsed.errors.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-rose-700">
              {parsed.errors.slice(0, 10).map((line) => (
                <li key={line}>{line}</li>
              ))}
              {parsed.errors.length > 10 && (
                <li>{t('import.more', { n: parsed.errors.length - 10 })}</li>
              )}
            </ul>
          )}
          {parsed.appeals.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={runImport}
              className="mt-2 min-h-11 rounded-lg bg-gov-600 px-4 py-2 font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
            >
              {busy ? t('import.importing') : t('import.run', { n: parsed.appeals.length })}
            </button>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      {result && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('import.csvResult', { inserted: result.inserted, problems: result.problems })}
          {result.failed > 0 ? ` ${t('import.csvFailedRows', { n: result.failed })}` : ''}
        </p>
      )}
    </section>
  );
}

function AppealsScreen({ direction, overview, roleId, refresh }) {
  const { t, localized } = useI18n();
  const [appeals, setAppeals] = useState(null);
  const [denied, setDenied] = useState(false);
  const [topicFilter, setTopicFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [search, setSearch] = useState('');
  const isStaff = STAFF_ROLES.includes(roleId);
  // The leadership reads appeals; entering and importing them stays with staff.
  const canRead = READING_ROLES.includes(roleId);

  const load = useCallback(async () => {
    try {
      const items = await getVoiceAppeals(direction.slug, roleId);
      setAppeals(items);
    } catch {
      setDenied(true);
    }
  }, [direction.slug, roleId]);

  useEffect(() => {
    if (!canRead) return;
    // Runs when the role changes; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [canRead, load]);

  const names = useMemo(
    () => ({
      topic: new Map(overview.topics.map((item) => [item.id, localized(item, 'name')])),
      district: new Map(overview.districts.map((item) => [item.id, localized(item, 'name')])),
    }),
    [overview.topics, overview.districts, localized],
  );

  const shownAppeals = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (appeals ?? []).filter(
      (appeal) =>
        (!topicFilter || appeal.topic_id === topicFilter) &&
        (!districtFilter || appeal.district_id === districtFilter) &&
        (!needle || `${appeal.address ?? ''} ${appeal.body ?? ''}`.toLowerCase().includes(needle)),
    );
  }, [appeals, topicFilter, districtFilter, search]);

  async function afterChange() {
    await Promise.all([load(), refresh()]);
  }

  if (!canRead || denied) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center text-[14px] text-city-muted">
        {t('appeals.denied')}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('appeals.title')}
      </h1>
      {isStaff && (
        <>
          <AppealForm
            direction={direction}
            overview={overview}
            roleId={roleId}
            onDone={afterChange}
          />
          <ImportPanel
            direction={direction}
            overview={overview}
            roleId={roleId}
            onDone={afterChange}
          />
        </>
      )}
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('appeals.all')}</h2>
        {!appeals ? (
          <div className="mt-3 h-20 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
        ) : appeals.length === 0 ? (
          <p className="mt-2 text-[14px] text-city-muted">{t('appeals.none')}</p>
        ) : (
          <>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <input
                type="search"
                aria-label={t('appeals.search')}
                placeholder={t('appeals.search')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="min-h-11 rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
              />
              <select
                aria-label={t('appeal.topic')}
                value={topicFilter}
                onChange={(event) => setTopicFilter(event.target.value)}
                className="min-h-11 rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
              >
                <option value="">{t('appeals.allTopics')}</option>
                {overview.topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {localized(topic, 'name')}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('voice.districts')}
                value={districtFilter}
                onChange={(event) => setDistrictFilter(event.target.value)}
                className="min-h-11 rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
              >
                <option value="">{t('appeals.allDistricts')}</option>
                {overview.districts.map((district) => (
                  <option key={district.id} value={district.id}>
                    {localized(district, 'name')}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-2 text-[12px] text-city-muted">
              {t('appeals.shown', { n: shownAppeals.length, total: appeals.length })}
            </p>
            <ul className="mt-2">
              {shownAppeals.map((appeal) => (
                <li key={appeal.id} className="border-t border-city-border py-2.5 first:border-t-0">
                  <div className="text-[14px] font-medium text-city-text">
                    {names.topic.get(appeal.topic_id) ?? '—'}
                  </div>
                  <div className="text-[12px] text-city-muted">
                    {formatDateTime(appeal.created_at)} · {t(`source.${appeal.source}`)} ·{' '}
                    {names.district.get(appeal.district_id) ?? t('appeals.noDistrict')}
                    {appeal.problem_id ? ` · ${t('appeals.inProblem')}` : ''}
                  </div>
                  {appeal.address && (
                    <div className="mt-0.5 text-[13px] text-city-text">{appeal.address}</div>
                  )}
                  {appeal.body && (
                    <div className="mt-0.5 text-[13px] text-city-muted">{appeal.body}</div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

function CountBars({ rows, valueKey }) {
  const { localized } = useI18n();
  const max = Math.max(1, ...rows.map((row) => row[valueKey]));
  return (
    <ul className="mt-3 flex flex-col gap-1.5">
      {rows.map((row) => (
        <li
          key={row.id}
          className="grid grid-cols-[minmax(0,160px)_1fr_32px] items-center gap-2 text-[13px]"
        >
          <span className="truncate text-city-muted" title={localized(row, 'name')}>
            {localized(row, 'name')}
          </span>
          <span className="h-3 overflow-hidden rounded-sm bg-city-surface2">
            {row[valueKey] > 0 && (
              <span
                className="block h-full rounded-r bg-gov-600"
                style={{ width: `${(row[valueKey] / max) * 100}%` }}
              />
            )}
          </span>
          <span className="text-right font-medium text-city-text">{row[valueKey]}</span>
        </li>
      ))}
    </ul>
  );
}

function ServiceRating({ overview }) {
  const { t, localized } = useI18n();
  const rows = rateServices(overview.problems, overview.services);
  if (rows.length === 0) return null;
  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('rating.services')}</h2>
      <p className="mt-0.5 text-[12px] text-city-muted">{t('rating.servicesNote')}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="text-city-muted">
            <tr>
              <th scope="col" className="py-1.5 pr-3 font-medium">
                {t('rating.service')}
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                {t('rating.onTime')}
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                {t('rating.open')}
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                {t('rating.overdue')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-city-border text-city-text">
                <td className="py-1.5 pr-3">{localized(row.service, 'name')}</td>
                <td className="px-2 py-1.5 text-right">
                  {row.onTimePercent === null ? '—' : `${row.onTimePercent}%`} ({row.resolved})
                </td>
                <td className="px-2 py-1.5 text-right">{row.open}</td>
                <td
                  className={`py-1.5 pl-2 text-right ${row.overdue > 0 ? 'font-semibold text-rose-700' : ''}`}
                >
                  {row.overdue}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function VoiceExcelButton({ overview, days }) {
  const { lang, t, localized } = useI18n();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { default: writeExcelFile } = await import('write-excel-file/browser');
      const head = (...titles) => titles.map((value) => ({ value, fontWeight: 'bold' }));
      const name = (rows, id) => {
        const row = rows.find((item) => item.id === id);
        return row ? localized(row, 'name') : '';
      };
      await writeExcelFile([
        {
          sheet: t('voice.topics'),
          data: [
            head(
              t('voice.colTopic'),
              t('voice.colNow'),
              t('voice.colBefore'),
              t('voice.colGrowth'),
            ),
            ...overview.analytics.topics.map((row) => [
              { value: localized(row, 'name') },
              { value: row.current, type: Number },
              { value: row.previous, type: Number },
              { value: describeGrowth(row, lang) },
            ]),
          ],
        },
        {
          sheet: t('voice.districts'),
          data: [
            head(t('voice.districts'), t('voice.colNow')),
            ...overview.analytics.districts.map((row) => [
              { value: localized(row, 'name') },
              { value: row.count, type: Number },
            ]),
          ],
        },
        {
          sheet: t('voice.problems'),
          data: [
            head(
              t('voice.colTopic'),
              t('voice.districts'),
              t('rating.service'),
              t('excel.appeals'),
              t('excel.status'),
              t('excel.due'),
            ),
            ...overview.problems.map((problem) => [
              { value: name(overview.topics, problem.topic_id) },
              { value: name(overview.districts, problem.district_id) },
              { value: name(overview.services, problem.service_id) },
              { value: problem.appeal_count, type: Number },
              { value: problem.status === 'resolved' ? t('excel.resolved') : t('excel.open') },
              { value: new Date(problem.due_at).toLocaleDateString('ru-RU') },
            ]),
          ],
        },
      ]).toFile(`golos-raiona-${days}d.xlsx`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={download}
      className="min-h-11 rounded-lg border border-city-border-hover bg-white px-3 py-1.5 text-[14px] font-medium text-city-text disabled:opacity-50"
    >
      {busy ? t('summary.preparing') : 'Excel'}
    </button>
  );
}

function TopicsScreen({ overview, days, setDays, roleId, refresh }) {
  const { analytics, problems } = overview;
  const { lang, t, localized } = useI18n();
  const open = problems.filter((problem) => problem.status === 'open');
  const closed = problems.filter((problem) => problem.status !== 'open');

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
          {t('voice.topicsTitle')}
        </h1>
        <VoiceExcelButton overview={overview} days={days} />
        <div role="group" aria-label={t('voice.period')} className="flex gap-1">
          {PERIOD_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={days === option}
              onClick={() => setDays(option)}
              className={`min-h-11 rounded-lg px-3 py-1.5 text-[14px] ${
                days === option
                  ? 'border border-gov-600 bg-gov-600 font-semibold text-white'
                  : 'border border-city-border-hover bg-white text-city-text hover:border-gov-600'
              }`}
            >
              {t('voice.days', { n: option })}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-city-border bg-white p-4">
          <div className="text-[13px] text-city-muted">{t('voice.total')}</div>
          <div className="mt-1 text-[28px] font-bold text-city-text">{analytics.total}</div>
        </div>
        <div className="rounded-xl border border-city-border bg-white p-4">
          <div className="text-[13px] text-city-muted">{t('voice.openProblems')}</div>
          <div className="mt-1 text-[28px] font-bold text-city-text">{open.length}</div>
        </div>
      </div>

      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('voice.topics')}</h2>
        <p className="mt-0.5 text-[12px] text-city-muted">{t('voice.growthNote', { n: days })}</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="text-city-muted">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  {t('voice.colTopic')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  {t('voice.colNow')}
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  {t('voice.colBefore')}
                </th>
                <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                  {t('voice.colGrowth')}
                </th>
              </tr>
            </thead>
            <tbody>
              {analytics.topics.map((topic) => (
                <tr key={topic.id} className="border-t border-city-border text-city-text">
                  <td className="py-1.5 pr-3">{localized(topic, 'name')}</td>
                  <td className="px-3 py-1.5 text-right">{topic.current}</td>
                  <td className="px-3 py-1.5 text-right text-city-muted">{topic.previous}</td>
                  <td className="py-1.5 pl-3 text-right">{describeGrowth(topic, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('voice.districts')}</h2>
        <CountBars rows={analytics.districts} valueKey="count" />
        {analytics.unknownDistrict > 0 && (
          <p className="mt-2 text-[12px] text-city-muted">
            {t('voice.noDistrictCount', { n: analytics.unknownDistrict })}
          </p>
        )}
      </section>

      <ServiceRating overview={overview} />

      <section>
        <h2 className="text-[14px] font-semibold text-city-text">{t('voice.problems')}</h2>
        <p className="mt-0.5 text-[12px] text-city-muted">
          {t('voice.rule', {
            min: overview.settings.systemic_min_reports,
            radius: overview.settings.systemic_radius_m,
            days: overview.settings.systemic_window_days,
          })}
        </p>
        <div className="mt-3 flex flex-col gap-3">
          {open.length + closed.length === 0 && (
            <p className="text-[14px] text-city-muted">{t('common.noneYet')}</p>
          )}
          {[...open, ...closed].map((problem) => (
            <ProblemCard key={problem.id} problem={problem} roleId={roleId} onDone={refresh} />
          ))}
        </div>
      </section>
    </div>
  );
}

function SettingsScreen({ direction, overview, roleId, refresh }) {
  const { t } = useI18n();
  const { ruleSettings, telegramInvites } = getDirectionModule(direction.module);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('common.settings')}
      </h1>
      <RuleSettingsForm
        direction={direction}
        fields={ruleSettings}
        settings={overview.settings}
        roleId={roleId}
        onSaved={refresh}
      />
      <VoiceDirectories
        direction={direction}
        overview={overview}
        roleId={roleId}
        refresh={refresh}
      />
      <TelegramPanel direction={direction} purposes={telegramInvites} roleId={roleId} />
      {roleId === 'akimat' && <MembersPanel direction={direction} />}
    </div>
  );
}

function LogScreen({ overview }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-3 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('log.title')}
      </h1>
      {overview.log.length === 0 ? (
        <p className="text-[14px] text-city-muted">{t('log.none')}</p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-city-border bg-white">
          {overview.log.map((entry) => (
            <li key={entry.id} className="border-t border-city-border px-4 py-3 first:border-t-0">
              <div className="text-[14px] text-city-text">{entry.summary}</div>
              <div className="mt-0.5 text-[12px] text-city-muted">
                {formatDateTime(entry.created_at)} ·{' '}
                {entry.is_automatic ? t('log.autoRule') : t('log.staff')}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function VoiceWorkspace({ direction, screenId, roleId }) {
  const [days, setDays] = useState(DEFAULT_DAYS);
  const { t, localized } = useI18n();

  const fetcher = useCallback(() => getVoiceOverview(direction.slug, days), [direction.slug, days]);
  const query = useCachedQuery(`voice:${direction.slug}:${days}`, fetcher, {
    persist: true,
    keepPrevious: true,
  });
  const { refresh: refreshQuery } = query;

  // After someone changes something: wait for the new data, and update the counter.
  const refresh = useCallback(async () => {
    await refreshQuery().catch(() => {});
    announceDirectionDataChanged();
  }, [refreshQuery]);

  const raw = query.data ?? null;
  const overview = useMemo(() => {
    if (!raw) return null;
    const names = (rows) => new Map(rows.map((row) => [row.id, localized(row, 'name')]));
    const topics = names(raw.topics);
    const services = names(raw.services);
    const districts = names(raw.districts);
    return {
      ...raw,
      problems: raw.problems.map((problem) => ({
        ...problem,
        topicName: topics.get(problem.topic_id),
        serviceName: services.get(problem.service_id),
        districtName: districts.get(problem.district_id),
      })),
    };
  }, [raw, localized]);

  if (query.error) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
        <p className="text-[14px] text-city-text">{t('common.dataFailed')}</p>
        <button
          type="button"
          onClick={refresh}
          className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px]"
        >
          {t('common.retry')}
        </button>
      </div>
    );
  }
  if (!overview) {
    return <div className="flex-1 animate-pulse bg-city-surface2" aria-busy="true" />;
  }

  const props = { direction, overview, roleId, refresh };
  return (
    <>
      <KeepAlive active={screenId === 'today'}>
        <VoiceToday
          direction={direction}
          overview={overview}
          days={days}
          roleId={roleId}
          renderProblem={(problem) => (
            <ProblemCard problem={problem} roleId={roleId} onDone={refresh} />
          )}
        />
      </KeepAlive>
      <KeepAlive active={screenId === 'dashboard'}>
        <VoiceDashboard
          overview={overview}
          days={days}
          setDays={setDays}
          roleId={roleId}
          refresh={refresh}
          exportButton={<VoiceExcelButton overview={overview} days={days} />}
        />
      </KeepAlive>
      <KeepAlive active={screenId === 'map'}>
        <MapScreen {...props} />
      </KeepAlive>
      <KeepAlive active={screenId === 'appeals'}>
        <AppealsScreen {...props} />
      </KeepAlive>
      <KeepAlive active={screenId === 'topics'}>
        <TopicsScreen {...props} days={days} setDays={setDays} />
      </KeepAlive>
      <KeepAlive active={screenId === 'log'}>
        <LogScreen {...props} />
      </KeepAlive>
      <KeepAlive active={screenId === 'settings'}>
        <SettingsScreen {...props} />
      </KeepAlive>
    </>
  );
}
