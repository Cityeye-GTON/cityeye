'use client';

import { useEffect, useId, useRef } from 'react';
import { CircleHelp, X } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';

/**
 * The few parts every staff screen is built from, so all screens look and
 * behave the same: a page header, status pills, tabs, a side drawer for
 * details and a dialog for actions. Sizes: controls 40px high, 8px steps.
 */

export const BUTTON_PRIMARY =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50';
export const BUTTON_SECONDARY =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-city-border bg-white px-4 text-[14px] font-medium text-city-text hover:border-gov-600 disabled:opacity-50';
export const BUTTON_DANGER =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-rose-300 bg-white px-4 text-[14px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50';
export const FIELD =
  'mt-1 block w-full rounded-md border border-city-border bg-white px-3 py-2 text-[14px] text-city-text';

/** Title on the left, the screen's actions on the right, filters below. */
export function PageHeader({ title, actions, children }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold text-city-text">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

const PILL_TONES = {
  red: 'border-rose-200 bg-rose-50 text-rose-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  blue: 'border-gov-100 bg-gov-50 text-gov-700',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  grey: 'border-city-border bg-city-surface2 text-city-muted',
};

export function Pill({ tone = 'grey', children }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${PILL_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/** Tabs that filter a list; each shows how many items it holds. */
export function Tabs({ items, value, onChange, label }) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 overflow-x-auto border-b border-city-border [scrollbar-width:none]"
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`-mb-px flex min-h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-[14px] ${
              active
                ? 'border-gov-600 font-semibold text-gov-700'
                : 'border-transparent text-city-muted hover:text-city-text'
            }`}
          >
            {item.label}
            {item.count != null && (
              <span
                className={`rounded-full px-1.5 text-[12px] tabular-nums ${
                  item.urgent && item.count > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-city-surface2 text-city-muted'
                }`}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Closes on Escape; returns focus where it was. */
function useEscape(open, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before instanceof HTMLElement) before.focus();
    };
  }, [open, onClose]);
}

/**
 * Details of one item, sliding in from the right over the screen (full
 * screen on a phone). The list stays where it was underneath.
 */
export function Drawer({ open, title, subtitle, onClose, footer, children }) {
  const { lang } = useI18n();
  const titleId = useId();
  const panelRef = useRef(null);
  useEscape(open, onClose);
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={lang === 'kk' ? 'Жабу' : 'Закрыть'}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/20"
      />
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-full w-full flex-col bg-white outline-none sm:w-[480px] sm:border-l sm:border-city-border"
      >
        <header className="flex items-start gap-3 border-b border-city-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[18px] font-semibold text-city-text">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-[13px] text-city-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'kk' ? 'Жабу' : 'Закрыть'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-city-border text-city-muted hover:text-city-text"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <footer className="flex flex-wrap gap-2 border-t border-city-border px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        )}
      </section>
    </div>
  );
}

/** A small window for one action: a title, its fields, and its buttons. */
export function Dialog({ open, title, onClose, children }) {
  const { lang } = useI18n();
  const titleId = useId();
  const boxRef = useRef(null);
  useEscape(open, onClose);
  useEffect(() => {
    if (open) boxRef.current?.querySelector('textarea, input, select, button')?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <button
        type="button"
        aria-label={lang === 'kk' ? 'Жабу' : 'Закрыть'}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/30"
      />
      <section
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full max-w-[480px] rounded-t-lg border border-city-border bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-lg"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-[17px] font-semibold text-city-text">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'kk' ? 'Жабу' : 'Закрыть'}
            className="flex h-9 w-9 items-center justify-center rounded-md text-city-muted hover:text-city-text"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </section>
    </div>
  );
}

/** An explanation kept out of the way: a small « ? » that shows it on hover. */
export function InfoHint({ text }) {
  if (!text) return null;
  return (
    <span
      title={text}
      aria-label={text}
      role="img"
      className="inline-flex shrink-0 cursor-help align-middle text-city-subtle hover:text-city-muted"
    >
      <CircleHelp size={15} aria-hidden="true" />
    </span>
  );
}

export function EmptyNote({ children }) {
  return (
    <p className="rounded-lg border border-dashed border-city-border bg-white px-4 py-8 text-center text-[14px] text-city-muted">
      {children}
    </p>
  );
}
