'use client';

import { useCallback, useEffect, useState } from 'react';
import { confirmAppealTopic, getTopicReview, updateDirectionSettings } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';
import {
  REVIEW_HOURS_MAX,
  REVIEW_HOURS_MIN,
  REVIEW_ROLES,
  reviewHours,
  reviewNotes,
  sortReviewQueue,
} from '../../lib/voice/topicReview';
import { DIRECTION_DATA_CHANGED } from '../directions/useOverdueCount';
import { ErrorText, formatDateTime } from './ProblemViews';

const NOTE_CLASS = {
  'review.suggested': 'border-city-border bg-city-surface2 text-city-muted',
  'review.unsure': 'border-amber-300 bg-amber-50 text-amber-800',
};

function ReviewRow({ appeal, topics, districtName, busy, onConfirm }) {
  const { t, localized } = useI18n();
  const [topicId, setTopicId] = useState(appeal.topic_id ?? '');
  const selectId = `review-topic-${appeal.id}`;
  const place = [appeal.address, districtName].filter(Boolean).join(' · ');

  return (
    <li className="grid gap-3 border-t border-city-border py-3 first:border-t-0 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
      <div className="min-w-0">
        <div className="text-[12px] text-city-muted">
          {formatDateTime(appeal.created_at)}
          {appeal.code ? ` · ${t('review.number', { code: appeal.code })}` : ''}
        </div>
        <p className="mt-1 whitespace-pre-line break-words text-[14px] text-city-text">
          {appeal.body || t('review.noText')}
        </p>
        <div className="mt-1 text-[13px] text-city-muted">
          {place || t('review.noPlace')}
          {appeal.photo_url && (
            <>
              {' · '}
              <a
                href={appeal.photo_url}
                target="_blank"
                rel="noreferrer"
                className="text-gov-700 underline underline-offset-2"
              >
                {t('review.photo')}
              </a>
            </>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor={selectId} className="text-[13px] text-city-muted">
            {t('appeal.topic')}
          </label>
          {reviewNotes(appeal).map((key) => (
            <span
              key={key}
              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${NOTE_CLASS[key]}`}
            >
              {t(key)}
            </span>
          ))}
        </div>
        <div className="mt-1 flex gap-2">
          <select
            id={selectId}
            value={topicId}
            onChange={(event) => setTopicId(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
          >
            {!topicId && <option value="">{t('appeal.chooseTopic')}</option>}
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {localized(topic, 'name')}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !topicId}
            onClick={() => onConfirm(appeal, topicId)}
            className="min-h-11 shrink-0 rounded-lg bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
          >
            {busy ? t('common.saving') : t('review.confirm')}
          </button>
        </div>
      </div>
    </li>
  );
}

/**
 * The «Проверить тему» queue: appeals written in the resident's own words wait
 * here, oldest first, until someone confirms or changes the suggested topic.
 * `hideWhenEmpty` keeps it out of the way on a screen where it is an extra.
 */
export function TopicReview({ direction, overview, roleId, onDone, hideWhenEmpty = false }) {
  const { t, localized, errorText } = useI18n();
  const [appeals, setAppeals] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const canReview = REVIEW_ROLES.includes(roleId);

  const load = useCallback(async () => {
    try {
      setAppeals(sortReviewQueue(await getTopicReview(direction.slug, roleId)));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [direction.slug, roleId]);

  useEffect(() => {
    if (!canReview) return undefined;
    // Runs when the role changes; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    window.addEventListener(DIRECTION_DATA_CHANGED, load);
    return () => window.removeEventListener(DIRECTION_DATA_CHANGED, load);
  }, [canReview, load]);

  async function confirm(appeal, topicId) {
    setBusyId(appeal.id);
    setError(null);
    setNotice(null);
    try {
      const result = await confirmAppealTopic(direction.slug, appeal.id, topicId, roleId);
      setAppeals((current) => (current ?? []).filter((row) => row.id !== appeal.id));
      setNotice(result?.already ? t('review.already') : t('review.done'));
    } catch (confirmError) {
      setError(errorText(confirmError, 'common.saveFailed'));
      return;
    } finally {
      setBusyId(null);
    }
    onDone?.();
  }

  if (!canReview) return null;
  if (hideWhenEmpty && !appeals?.length && !notice) return null;

  const topics = overview.topics.filter((topic) => topic.is_active);
  const districtName = (appeal) => {
    const district = overview.districts.find((item) => item.id === appeal.district_id);
    return district ? localized(district, 'name') : appeal.district;
  };

  return (
    <section
      aria-labelledby="topic-review-title"
      className="rounded-xl border border-city-border bg-white p-4"
    >
      <h2 id="topic-review-title" className="text-[16px] font-semibold text-city-text">
        {t('review.title', { n: appeals?.length ?? '…' })}
      </h2>
      <p className="mt-1 text-[13px] text-city-muted">
        {t('review.help')} {t('review.autoAfter', { n: reviewHours(overview.settings) })}
      </p>
      {notice && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {notice}
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      {loadError && !appeals ? (
        <ErrorText>{t('review.failed')}</ErrorText>
      ) : !appeals ? (
        <div className="mt-3 h-20 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
      ) : appeals.length === 0 ? (
        <p className="mt-3 text-[14px] text-city-muted">{t('review.empty')}</p>
      ) : (
        <ul className="mt-2">
          {appeals.map((appeal) => (
            <ReviewRow
              key={appeal.id}
              appeal={appeal}
              topics={topics}
              districtName={districtName(appeal)}
              busy={busyId === appeal.id}
              onConfirm={confirm}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Settings: send confident suggestions on at once, and when unchecked ones go on by themselves. */
export function TopicReviewSettings({ direction, settings, roleId, canEdit, onSaved }) {
  const { t, errorText } = useI18n();
  const savedDirect = settings?.topic_review_direct === true;
  const savedHours = reviewHours(settings);
  const [direct, setDirect] = useState(null);
  const [hours, setHours] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const shownDirect = direct ?? savedDirect;
  const shownHours = hours ?? String(savedHours);
  const changes = {
    ...(shownDirect !== savedDirect ? { topic_review_direct: shownDirect } : {}),
    ...(Number(shownHours) !== savedHours ? { topic_review_hours: Number(shownHours) } : {}),
  };
  const dirty = Object.keys(changes).length > 0;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updateDirectionSettings(direction.slug, changes, roleId);
      await onSaved?.();
      setDirect(null);
      setHours(null);
      setSaved(true);
    } catch (saveError) {
      setError(errorText(saveError, 'common.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('reviewSettings.title')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('reviewSettings.help')}</p>
      <label className="mt-3 flex items-start gap-2 text-[13px] font-medium text-city-text">
        <input
          type="checkbox"
          checked={shownDirect}
          disabled={!canEdit}
          onChange={(event) => {
            setSaved(false);
            setDirect(event.target.checked);
          }}
          className="mt-0.5 h-5 w-5 shrink-0 accent-gov-600"
        />
        <span>
          {t('reviewSettings.direct')}
          <span className="mt-0.5 block text-[12px] font-normal text-city-muted">
            {t('reviewSettings.directHint')}
          </span>
        </span>
      </label>
      <label className="mt-4 block text-[13px] font-medium text-city-text">
        {t('reviewSettings.hours')}
        <span className="mt-1 flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            required
            step={1}
            min={REVIEW_HOURS_MIN}
            max={REVIEW_HOURS_MAX}
            value={shownHours}
            disabled={!canEdit}
            onChange={(event) => {
              setSaved(false);
              setHours(event.target.value);
            }}
            className="w-28 rounded-lg border border-city-border bg-white p-2 text-[14px] font-normal text-city-text"
          />
          <span className="font-normal text-city-muted">{t('reviewSettings.unit')}</span>
        </span>
        <span className="mt-1 block text-[12px] font-normal text-city-muted">
          {t('reviewSettings.hoursHint')}{' '}
          {t('rules.range', { min: REVIEW_HOURS_MIN, max: REVIEW_HOURS_MAX })}
        </span>
      </label>
      {canEdit && (
        <button
          type="submit"
          disabled={busy || !dirty}
          className="mt-4 min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {busy ? t('common.saving') : t('common.save')}
        </button>
      )}
      {saved && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('common.saved')}
        </p>
      )}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
