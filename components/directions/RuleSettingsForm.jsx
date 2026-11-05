'use client';

import { useState } from 'react';
import { updateDirectionSettings } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';

/** Rule parameters of a direction. Sends only what changed; the server checks the limits. */
export function RuleSettingsForm({ direction, fields, settings, roleId, onSaved }) {
  const { t, localized, errorText } = useI18n();
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const saveValue = (field) => settings?.[field.key] ?? field.fallback;
  const changes = Object.fromEntries(
    fields
      .filter((field) => draft[field.key] !== undefined)
      .filter((field) => Number(draft[field.key]) !== saveValue(field))
      .map((field) => [field.key, Number(draft[field.key])]),
  );
  const dirty = Object.keys(changes).length > 0;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updateDirectionSettings(direction.slug, changes, roleId);
      await onSaved?.();
      setDraft({});
      setSaved(true);
    } catch (saveError) {
      setError(errorText(saveError, 'common.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('rules.title')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('rules.help')}</p>
      <div className="mt-3 flex flex-col gap-4">
        {fields.map((field) => (
          <label key={field.key} className="block text-[13px] font-medium text-city-text">
            {localized(field)}
            <span className="mt-1 flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                required
                step={1}
                min={field.min}
                max={field.max}
                value={draft[field.key] ?? saveValue(field)}
                onChange={(event) => {
                  setSaved(false);
                  setDraft((current) => ({ ...current, [field.key]: event.target.value }));
                }}
                className="w-28 rounded-lg border border-city-border bg-white p-2 text-[14px] font-normal text-city-text"
              />
              <span className="font-normal text-city-muted">{localized(field, 'unit')}</span>
            </span>
            <span className="mt-1 block text-[12px] font-normal text-city-muted">
              {localized(field, 'hint')} {t('rules.range', { min: field.min, max: field.max })}
            </span>
          </label>
        ))}
      </div>
      <button
        type="submit"
        disabled={busy || !dirty}
        className="mt-4 min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
      >
        {busy ? t('common.saving') : t('common.save')}
      </button>
      {saved && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('common.saved')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-rose-700">
          {error}
        </p>
      )}
    </form>
  );
}
