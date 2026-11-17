'use client';

import { ChevronDown, ChevronUp, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { useFolded } from './Fold';

/**
 * Details next to a map. A side column on large screens, which folds to a
 * thin strip to give the map the whole width; on a phone a sheet over the map,
 * so the map stays usable and nothing needs long scrolling.
 * `--tabbar-h` is the height of the bottom menu, set by the workspace.
 */
export function MapPanel({ title, open, onToggle, children }) {
  const { lang } = useI18n();
  const [folded, toggleFolded] = useFolded('map-side-panel', false);
  const foldLabel = folded
    ? lang === 'kk'
      ? 'Панельді ашу'
      : 'Показать панель'
    : lang === 'kk'
      ? 'Панельді жию'
      : 'Скрыть панель';

  return (
    <aside
      className={`glass-bar fixed inset-x-0 z-30 flex flex-col rounded-t-3xl bg-white shadow-[0_-6px_24px_rgba(15,23,42,0.16)] bottom-[calc(var(--tabbar-h,0px)+env(safe-area-inset-bottom))] sm:bottom-0 lg:static lg:z-auto lg:shrink-0 lg:rounded-none lg:border-l lg:border-city-border lg:shadow-none lg:transition-[width] lg:duration-300 ${
        folded ? 'lg:w-[60px]' : 'lg:w-[360px]'
      } ${open ? 'max-h-[72dvh] lg:max-h-none' : ''}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-12 w-full shrink-0 items-center justify-between gap-3 px-4 py-2 text-left text-[14px] font-semibold text-city-text lg:hidden"
      >
        <span className="min-w-0">{title}</span>
        {open ? (
          <ChevronDown size={20} aria-hidden="true" className="shrink-0 text-city-muted" />
        ) : (
          <ChevronUp size={20} aria-hidden="true" className="shrink-0 text-city-muted" />
        )}
      </button>

      <div
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 lg:block lg:p-4 ${
          open ? '' : 'hidden'
        } ${folded ? 'lg:!px-2.5' : ''}`}
      >
        <div
          className={`mb-3 hidden items-start gap-2 lg:flex ${folded ? 'lg:justify-center' : ''}`}
        >
          {!folded && (
            <h2 className="min-w-0 flex-1 text-[14px] font-semibold text-city-text">{title}</h2>
          )}
          <button
            type="button"
            onClick={toggleFolded}
            aria-expanded={!folded}
            aria-label={foldLabel}
            title={foldLabel}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-city-border bg-white text-city-muted hover:border-city-border-hover hover:bg-city-surface2 hover:text-city-text"
          >
            {folded ? (
              <PanelRightOpen size={17} aria-hidden="true" />
            ) : (
              <PanelRightClose size={17} aria-hidden="true" />
            )}
          </button>
        </div>
        <div className={folded ? 'lg:hidden' : ''}>{children}</div>
      </div>
    </aside>
  );
}
