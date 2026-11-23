'use client';

import { useState } from 'react';
import { dismissVoiceProblem } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';

export const DISMISSING_ROLES = ['operator', 'akimat'];

const TEXT = {
  ru: {
    open: 'Это не настоящая проблема',
    label: 'Почему отклоняете',
    placeholder: 'Например: одинаковые обращения с одного устройства, спам',
    send: 'Отклонить проблему',
    cancel: 'Отмена',
    sending: 'Отклоняем…',
    failed: 'Не удалось отклонить проблему.',
    note: 'Проблема исчезнет с сайта для жителей. Причина видна только сотрудникам и записывается в журнал.',
  },
  kk: {
    open: 'Бұл нақты мәселе емес',
    label: 'Неге қабылдамайсыз',
    placeholder: 'Мысалы: бір құрылғыдан бірдей өтініштер, спам',
    send: 'Мәселені қабылдамау',
    cancel: 'Бас тарту',
    sending: 'Орындалуда…',
    failed: 'Мәселені қабылдамау мүмкін болмады.',
    note: 'Мәселе тұрғындар сайтынан жойылады. Себебін тек қызметкерлер көреді, ол журналға жазылады.',
  },
};

/**
 * Dismiss a systemic problem made of spam or look-alike appeals. Hidden behind
 * a plain link so it is not pressed by accident; the reason is required.
 */
export function DismissForm({ problem, roleId, onDone, startOpen = false, onCancel }) {
  const { lang } = useI18n();
  const text = (key) => TEXT[lang]?.[key] ?? TEXT.ru[key];
  const [open, setOpen] = useState(startOpen);
  const [reason, setReason] = useState('');
  const [state, setState] = useState({ busy: false, error: null });

  if (!DISMISSING_ROLES.includes(roleId) || problem.status !== 'open') return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 min-h-9 text-[13px] text-city-muted underline underline-offset-2 hover:text-city-text"
      >
        {text('open')}
      </button>
    );
  }

  async function submit(event) {
    event.preventDefault();
    setState({ busy: true, error: null });
    try {
      await dismissVoiceProblem(problem.id, reason, roleId);
      setState({ busy: false, error: null });
      await onDone?.();
    } catch (error) {
      setState({
        busy: false,
        error: lang === 'ru' && error?.message ? error.message : text('failed'),
      });
    }
  }

  return (
    <form onSubmit={submit} className={startOpen ? '' : 'mt-3 border-t border-city-border pt-3'}>
      <label className="block text-[13px] font-medium text-city-text">
        {text('label')}
        <textarea
          rows={2}
          required
          minLength={5}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={text('placeholder')}
          className="mt-1 w-full rounded-lg border border-city-border p-2 text-[13px] text-city-text"
        />
      </label>
      <p className="mt-1 text-[12px] text-city-muted">{text('note')}</p>
      {state.error && (
        <p role="alert" className="mt-1 text-[13px] text-rose-700">
          {state.error}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={state.busy}
          className="min-h-10 rounded-md border border-rose-300 bg-white px-3 py-2 text-[13px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
        >
          {state.busy ? text('sending') : text('send')}
        </button>
        <button
          type="button"
          onClick={() => (onCancel ? onCancel() : setOpen(false))}
          className="min-h-10 rounded-md border border-city-border bg-white px-3 py-2 text-[13px] text-city-text hover:bg-city-surface2"
        >
          {text('cancel')}
        </button>
      </div>
    </form>
  );
}
