'use client';

import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  createTelegramInvite,
  getEscalationLevels,
  getTelegramConnections,
  removeEscalationRecipient,
  saveEscalationLevels,
} from '../../lib/client/api';
import {
  draftToLevels,
  levelsToDraft,
  mergeLevelsDraft,
  sameLevels,
  validateLevels,
} from '../../lib/directions/escalationLevels';
import { useI18n } from '../../lib/i18n/useI18n';

const FIELD =
  'rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text disabled:bg-city-bg disabled:text-city-muted';
const BUTTON =
  'min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover disabled:opacity-50';

const PLACEHOLDERS = { 2: 'levels.example2', 3: 'levels.example3' };

/**
 * Who gets a Telegram message when a deadline passes, and how many hours later.
 * Up to three levels; messages never go above the last switched-on one.
 */
export function EscalationSettings({ direction, roleId, canEdit }) {
  const { t, lang, errorText } = useI18n();
  const [stored, setStored] = useState(null);
  const [draft, setDraft] = useState(null);
  // null until known; false hides the invite buttons and says why.
  const [telegram, setTelegram] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [invite, setInvite] = useState(null);

  const show = useCallback((levels) => {
    setStored(levels);
    setDraft(levelsToDraft(levels));
  }, []);

  useEffect(() => {
    let cancelled = false;
    getEscalationLevels(direction.slug, roleId)
      .then((levels) => {
        if (!cancelled) show(levels);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error);
      });
    getTelegramConnections(direction.slug, roleId)
      .then((result) => {
        if (!cancelled) setTelegram(Boolean(result?.configured));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [direction.slug, roleId, show]);

  if (loadError) {
    return (
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('levels.title')}</h2>
        <p role="alert" className="mt-2 text-[13px] text-rose-700">
          {errorText(loadError, 'levels.loadFailed')}
        </p>
      </section>
    );
  }
  if (!stored || !draft) return null;

  const payload = draftToLevels(draft, stored);
  const dirty = !sameLevels(payload, stored);

  // The server's checks are in Russian; Kazakh gets a short pointer to the level.
  const problemText = (result) => {
    if (lang === 'ru') return result.error;
    return result.level ? t('levels.check', { n: result.level }) : t('levels.checkAll');
  };

  const recipientLabel = (recipient) => {
    const number = /^Получатель (\d+)$/.exec(recipient.label ?? '');
    return number ? t('levels.recipient', { n: number[1] }) : recipient.label;
  };

  function change(level, patch) {
    setSaved(false);
    setProblem(null);
    setDraft((current) =>
      current.map((item) => (item.level === level ? { ...item, ...patch } : item)),
    );
  }

  // Recipients changed on the server: take the new list, keep unsaved edits.
  async function refreshKeepingEdits() {
    const levels = await getEscalationLevels(direction.slug, roleId);
    setDraft((current) => mergeLevelsDraft(current, stored, levels));
    setStored(levels);
  }

  async function run(action, fallbackKey, level) {
    setBusy(true);
    setProblem(null);
    setSaved(false);
    try {
      await action();
      return true;
    } catch (error) {
      setProblem({ level, text: errorText(error, fallbackKey) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const checked = validateLevels(payload);
    if (!checked.ok) {
      setSaved(false);
      setProblem({ level: checked.level, text: problemText(checked) });
      return;
    }
    setInvite(null);
    let result;
    const ok = await run(async () => {
      result = await saveEscalationLevels(direction.slug, checked.levels, roleId);
    }, 'common.saveFailed');
    if (!ok) return;
    setSaved(true);
    // The server answers with the saved levels; read them again only if it didn't.
    if (Array.isArray(result)) {
      show(result);
      return;
    }
    try {
      show(await getEscalationLevels(direction.slug, roleId));
    } catch {
      setSaved(false);
      setProblem({ text: t('levels.reloadFailed') });
    }
  }

  async function remove(level, recipient) {
    const label = recipientLabel(recipient);
    if (!window.confirm(t('levels.confirmRemove', { label, n: level }))) return;
    setInvite(null);
    await run(
      async () => {
        await removeEscalationRecipient(direction.slug, level, recipient.recipient, roleId);
        await refreshKeepingEdits();
      },
      'levels.removeFailed',
      level,
    );
  }

  async function createInvite(level) {
    setInvite(null);
    await run(
      async () => {
        const { link } = await createTelegramInvite(direction.slug, 'escalation', roleId, level);
        setInvite({ level, link });
      },
      'tg.failed',
      level,
    );
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('levels.title')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">
        {t('levels.help')} {canEdit ? '' : t('levels.viewOnly')}
      </p>
      <ul className="mt-3 divide-y divide-city-border border-y border-city-border">
        {draft.map((item) => {
          const savedLevel = stored.find((level) => level.level === item.level);
          const recipients = savedLevel?.recipients ?? [];
          const fieldsOff = !canEdit || busy;
          return (
            <li key={item.level} className="py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="w-20 text-[13px] font-semibold text-city-text">
                  {t('levels.level', { n: item.level })}
                </span>
                <input
                  type="text"
                  aria-label={t('levels.name', { n: item.level })}
                  maxLength={60}
                  placeholder={PLACEHOLDERS[item.level] ? t(PLACEHOLDERS[item.level]) : undefined}
                  disabled={fieldsOff}
                  value={item.name}
                  onChange={(event) => change(item.level, { name: event.target.value })}
                  className={`${FIELD} w-full sm:w-64`}
                />
                <span className="flex items-center gap-2 text-[13px] text-city-text">
                  {t('levels.before')}
                  <input
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={0}
                    max={720}
                    aria-label={t('levels.hours', { n: item.level })}
                    disabled={fieldsOff}
                    value={item.delay}
                    onChange={(event) => change(item.level, { delay: event.target.value })}
                    className={`${FIELD} w-20`}
                  />
                  {t('levels.after')}
                </span>
                <label className="flex min-h-11 items-center gap-2 text-[13px] text-city-text">
                  <input
                    type="checkbox"
                    // The first level is always on: someone must hear about an overdue task.
                    disabled={fieldsOff || item.level === 1}
                    checked={item.enabled}
                    onChange={(event) => change(item.level, { enabled: event.target.checked })}
                    className="h-4 w-4"
                  />
                  {t('levels.enabled')}
                </label>
              </div>
              {savedLevel?.enabled && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-city-text sm:pl-[92px]">
                  {recipients.length === 0 ? (
                    <span className="text-city-muted">{t('levels.noRecipients')}</span>
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-city-muted">{t('levels.recipients')}</span>
                      {recipients.map((recipient) => (
                        <span
                          key={recipient.recipient}
                          className="inline-flex items-center gap-1 rounded-md border border-city-border bg-city-bg py-0.5 pl-2 pr-0.5"
                        >
                          {recipientLabel(recipient)}
                          {canEdit && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => remove(item.level, recipient)}
                              aria-label={t('levels.remove', { label: recipientLabel(recipient) })}
                              title={t('levels.remove', { label: recipientLabel(recipient) })}
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-city-muted hover:bg-white hover:text-rose-700 disabled:opacity-50"
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      ))}
                    </span>
                  )}
                  {canEdit && telegram && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => createInvite(item.level)}
                      className={BUTTON}
                    >
                      {t('levels.invite')}
                    </button>
                  )}
                </div>
              )}
              {canEdit && item.enabled && !savedLevel?.enabled && (
                <p className="mt-2 text-[13px] text-city-muted sm:pl-[92px]">
                  {t('levels.saveToInvite')}
                </p>
              )}
              {invite?.level === item.level && (
                <p role="status" className="mt-2 text-[13px] text-city-text sm:pl-[92px]">
                  {t('levels.share', { n: item.level })} {t('tg.oneTime')}{' '}
                  <a
                    href={invite.link}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-gov-700 underline underline-offset-2"
                  >
                    {invite.link}
                  </a>
                </p>
              )}
              {problem?.level === item.level && (
                <p role="alert" className="mt-2 text-[13px] text-rose-700 sm:pl-[92px]">
                  {problem.text}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {canEdit && telegram === false && (
        <p className="mt-3 text-[13px] text-city-muted">{t('levels.noBot')}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-city-muted">{t('levels.ceiling')}</p>
        {canEdit && (
          <button
            type="submit"
            disabled={busy || !dirty}
            className="min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        )}
      </div>
      {saved && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('common.saved')}
        </p>
      )}
      {problem && !problem.level && (
        <p role="alert" className="mt-2 text-[13px] text-rose-700">
          {problem.text}
        </p>
      )}
    </form>
  );
}
