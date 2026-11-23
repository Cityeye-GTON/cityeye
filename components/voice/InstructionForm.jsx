'use client';

import { useState } from 'react';
import { Send } from 'lucide-react';
import { instructVoiceProblem } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';

export const INSTRUCTING_ROLES = ['leader', 'akimat'];

const TEXT = {
  ru: {
    label: 'Поручение службе',
    placeholder: 'Что сделать и к какому сроку',
    newDue: 'Новый срок (необязательно)',
    send: 'Дать поручение',
    sending: 'Отправляем…',
    sent: 'Поручение отправлено службе и записано в журнал.',
    failed: 'Не удалось отправить поручение.',
    note: 'Поручение видно в ходе работы по проблеме, в том числе жителям.',
  },
  kk: {
    label: 'Қызметке тапсырма',
    placeholder: 'Не істеу керек және қандай мерзімге',
    newDue: 'Жаңа мерзім (міндетті емес)',
    send: 'Тапсырма беру',
    sending: 'Жіберілуде…',
    sent: 'Тапсырма қызметке жіберілді және журналға жазылды.',
    failed: 'Тапсырманы жіберу мүмкін болмады.',
    note: 'Тапсырма мәселе бойынша жұмыс барысында, оның ішінде тұрғындарға да көрінеді.',
  },
};

/**
 * The leadership's word on a problem: a note to the service and, if needed, a
 * new deadline. Closing the problem stays with the service and the akimat.
 */
export function InstructionForm({
  problem,
  roleId,
  onDone,
  send,
  active,
  hint,
  label,
  bare = false,
}) {
  const { lang } = useI18n();
  const text = (key) => TEXT[lang]?.[key] ?? TEXT.ru[key];
  const [note, setNote] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [state, setState] = useState({ busy: false, error: null, sent: false });

  const isActive = active ?? problem.status === 'open';
  if (!INSTRUCTING_ROLES.includes(roleId) || !isActive) return null;

  async function submit(event) {
    event.preventDefault();
    setState({ busy: true, error: null, sent: false });
    try {
      if (send) await send(note, dueAt || null);
      else await instructVoiceProblem(problem.id, note, dueAt || null, roleId);
      setNote('');
      setDueAt('');
      setState({ busy: false, error: null, sent: true });
      await onDone?.();
    } catch (error) {
      setState({
        busy: false,
        error: lang === 'ru' && error?.message ? error.message : text('failed'),
        sent: false,
      });
    }
  }

  return (
    <form onSubmit={submit} className={bare ? '' : 'mt-3 border-t border-city-border pt-3'}>
      <label className="block text-[13px] font-medium text-city-text">
        {label ?? text('label')}
        <textarea
          rows={2}
          required
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={text('placeholder')}
          className="mt-1 w-full rounded-lg border border-city-border p-2 text-[13px] text-city-text"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-[12px] text-city-muted">
          {text('newDue')}
          <input
            type="date"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
            className="mt-1 block min-h-11 w-[170px] rounded-lg border border-city-border px-2 text-[13px]"
          />
        </label>
        <button
          type="submit"
          disabled={state.busy || !note.trim()}
          className="flex min-h-11 items-center gap-1.5 rounded-lg bg-gov-600 px-4 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          <Send size={14} aria-hidden="true" />
          {state.busy ? text('sending') : text('send')}
        </button>
      </div>
      <p className="mt-1 text-[11px] text-city-muted">{hint ?? text('note')}</p>
      {state.sent && (
        <p role="status" className="mt-1 text-[12px] text-emerald-700">
          {text('sent')}
        </p>
      )}
      {state.error && (
        <p role="alert" className="mt-1 text-[12px] text-rose-700">
          {state.error}
        </p>
      )}
    </form>
  );
}
