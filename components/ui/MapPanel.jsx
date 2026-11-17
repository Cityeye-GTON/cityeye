'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Details next to a map. A side column on large screens; on a phone a sheet
 * over the map, so the map stays usable and nothing needs long scrolling.
 * `--tabbar-h` is the height of the bottom menu, set by the workspace.
 */
export function MapPanel({ title, open, onToggle, children }) {
  return (
    <aside
      className={`glass-bar fixed inset-x-0 z-30 flex flex-col rounded-t-2xl bg-white shadow-[0_-6px_24px_rgba(15,23,42,0.16)] bottom-[calc(var(--tabbar-h,0px)+env(safe-area-inset-bottom))] sm:bottom-0 lg:static lg:z-auto lg:w-[360px] lg:shrink-0 lg:rounded-none lg:border-l lg:border-city-border lg:shadow-none ${
        open ? 'max-h-[72dvh] lg:max-h-none' : ''
      }`}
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
        }`}
      >
        <h2 className="mb-3 hidden text-[14px] font-semibold text-city-text lg:block">{title}</h2>
        {children}
      </div>
    </aside>
  );
}
