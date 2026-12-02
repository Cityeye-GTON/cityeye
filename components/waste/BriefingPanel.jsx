'use client';

import { useState } from 'react';
import { Copy, FileText, X } from 'lucide-react';
import { getWasteBriefing } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';

const STAFF_ROLES = ['inspector', 'akimat'];

/** Button and editable draft of a short note for management. */
export function BriefingButton({ roleId, busy, onClick }) {
  const { t } = useI18n();
  if (!STAFF_ROLES.includes(roleId)) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="flex min-h-11 items-center gap-1.5 rounded-lg border border-city-border-hover bg-white px-3 py-1.5 text-[14px] font-medium text-city-text disabled:opacity-50"
    >
      <FileText size={14} aria-hidden="true" />
      {busy ? t('summary.briefingWait') : t('summary.briefing')}
    </button>
  );
}

export function useBriefing(slug, days, lang, roleId) {
  const [state, setState] = useState({ busy: false, text: null, source: null, error: false });
  async function open() {
    setState((s) => ({ ...s, busy: true, error: false }));
    try {
      const result = await getWasteBriefing(slug, days, lang, roleId);
      setState({ busy: false, text: result.text, source: result.source, error: false });
    } catch {
      setState({ busy: false, text: null, source: null, error: true });
    }
  }
  const close = () => setState({ busy: false, text: null, source: null, error: false });
  return { ...state, open, close, setText: (text) => setState((s) => ({ ...s, text })) };
}

export function BriefingPanel({ briefing }) {
  const { lang, t } = useI18n();
  const [copied, setCopied] = useState(false);

  if (briefing.error) {
    return (
      <p role="alert" className="text-[13px] text-rose-700">
        {t('summary.briefingFailed')}
      </p>
    );
  }
  if (briefing.text === null) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(briefing.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-city-text">{t('summary.briefingTitle')}</h2>
        <button
          type="button"
          onClick={briefing.close}
          aria-label={lang === 'kk' ? 'Жабу' : 'Закрыть'}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-city-muted hover:text-city-text"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <textarea
        value={briefing.text}
        onChange={(event) => briefing.setText(event.target.value)}
        rows={8}
        className="mt-2 w-full rounded-lg border border-city-border-hover p-3 text-[14px] leading-relaxed text-city-text"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-city-muted">
          {t('summary.briefingDraft')}
          {briefing.source === 'rules' ? ` ${t('summary.briefingRules')}` : ''}
        </p>
        <button
          type="button"
          onClick={copy}
          className="flex min-h-11 items-center gap-1.5 rounded-lg border border-city-border-hover bg-white px-3 py-1.5 text-[14px] font-medium text-city-text"
        >
          <Copy size={14} aria-hidden="true" />
          {copied ? t('summary.copied') : t('summary.copy')}
        </button>
      </div>
    </section>
  );
}
