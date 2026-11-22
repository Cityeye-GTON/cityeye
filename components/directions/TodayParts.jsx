'use client';

import { ChevronRight } from 'lucide-react';

export function TodayTile({ label, value, urgent = false, onClick, icon: Icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-24 items-center gap-3 rounded-card border bg-white p-4 text-left shadow-sm transition hover:border-gov-600 ${
        urgent ? 'border-rose-200' : 'border-city-border'
      }`}
    >
      {Icon && (
        <span
          aria-hidden="true"
          className={`hidden h-11 w-11 shrink-0 items-center justify-center rounded-full sm:flex ${
            urgent ? 'bg-rose-50 text-rose-600' : 'bg-gov-50 text-gov-600'
          }`}
        >
          <Icon size={20} />
        </span>
      )}
      <span className="min-w-0">
        <span className="block text-[13px] leading-tight text-city-muted">{label}</span>
        <span
          className={`mt-1 block text-[26px] font-semibold leading-tight tabular-nums ${urgent ? 'text-rose-700' : 'text-city-text'}`}
        >
          {value}
        </span>
      </span>
    </button>
  );
}

export function TodayList({ title, note, empty, children }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section className="rounded-card border border-city-border bg-white p-4">
      <h2 className="text-[16px] font-semibold text-city-text">{title}</h2>
      {note && <p className="mt-0.5 text-[12px] text-city-muted">{note}</p>}
      {hasRows ? (
        <ul className="mt-2 divide-y divide-city-border">{children}</ul>
      ) : (
        <p className="mt-2 text-[14px] text-city-muted">{empty}</p>
      )}
    </section>
  );
}

export function TodayRow({ title, detail, urgent = false, onClick }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-2 py-2 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium text-city-text">{title}</span>
          <span
            className={`mt-0.5 block text-[13px] ${urgent ? 'font-semibold text-rose-700' : 'text-city-muted'}`}
          >
            {detail}
          </span>
        </span>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-city-subtle" />
      </button>
    </li>
  );
}
