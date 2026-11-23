'use client';

import { useCallback, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { InfoHint } from './kit';

const STORAGE_PREFIX = 'cityeye_fold:';

/** Folded or not, remembered per panel in this browser. */
export function useFolded(storageKey, initial = false) {
  const [folded, setFolded] = useState(() => {
    if (!storageKey || typeof window === 'undefined') return initial;
    const saved = window.localStorage.getItem(STORAGE_PREFIX + storageKey);
    return saved === null ? initial : saved === '1';
  });
  const toggle = useCallback(() => {
    setFolded((value) => {
      const next = !value;
      if (storageKey) window.localStorage.setItem(STORAGE_PREFIX + storageKey, next ? '1' : '0');
      return next;
    });
  }, [storageKey]);
  return [folded, toggle];
}

/** A round glass button with a chevron that turns when the panel folds. */
export function FoldButton({ folded, onToggle, label, className = '' }) {
  const { lang } = useI18n();
  const action = folded
    ? lang === 'kk'
      ? 'Ашу'
      : 'Развернуть'
    : lang === 'kk'
      ? 'Жию'
      : 'Свернуть';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!folded}
      aria-label={label ? `${action}: ${label}` : action}
      title={action}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-city-border bg-white text-city-muted hover:border-city-border-hover hover:bg-city-surface2 hover:text-city-text ${className}`}
    >
      <ChevronDown
        size={18}
        aria-hidden="true"
        className={`transition-transform duration-200 ${folded ? '-rotate-90' : ''}`}
      />
    </button>
  );
}

/** Wraps what folds; it slides shut and open. */
export function FoldBody({ folded, children }) {
  return (
    <div className="fold-body" data-folded={folded ? 'true' : 'false'} aria-hidden={folded}>
      <div>{children}</div>
    </div>
  );
}

/**
 * A glass section with a title that folds. Its state is kept between visits,
 * so each person shapes the page to what they look at.
 */
export function FoldSection({
  title,
  subtitle,
  storageKey,
  defaultFolded = false,
  actions,
  className = '',
  id,
  children,
}) {
  const [folded, toggle] = useFolded(storageKey, defaultFolded);
  return (
    <section id={id} className={`rounded-xl border border-city-border bg-white p-4 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={toggle} className="min-w-0 flex-1 text-left">
          <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-city-text">
            {title}
            <InfoHint text={subtitle} />
          </h2>
        </button>
        {actions}
        <FoldButton folded={folded} onToggle={toggle} label={title} />
      </div>
      <FoldBody folded={folded}>{children}</FoldBody>
    </section>
  );
}

/** A map legend in a corner that folds to a small chip. */
export function MapLegend({ storageKey, children }) {
  const { lang } = useI18n();
  const [folded, toggle] = useFolded(storageKey, false);
  const title = lang === 'kk' ? 'Белгілер' : 'Легенда';
  return (
    <div className="absolute left-2 top-2 z-10 rounded-lg border border-city-border bg-white/95 px-2.5 py-1.5 text-[11px] text-city-text sm:left-14 sm:text-[12px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-city-muted">{title}</span>
        <FoldButton folded={folded} onToggle={toggle} label={title} className="h-7 w-7" />
      </div>
      <FoldBody folded={folded}>
        <ul className={`flex flex-col gap-0.5 pb-0.5 pt-1 ${folded ? 'max-w-0' : ''}`}>
          {children}
        </ul>
      </FoldBody>
    </div>
  );
}
