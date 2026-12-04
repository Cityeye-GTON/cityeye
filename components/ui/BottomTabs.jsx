'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MoreHorizontal } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';

const MAX_TABS = 5;

function Badge({ count, label }) {
  const { t } = useI18n();
  if (!(count > 0)) return null;
  return (
    <span className="absolute left-1/2 top-1 ml-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-semibold text-white">
      {count}
      <span className="sr-only"> {label ?? t('direction.overdueBadge')}</span>
    </span>
  );
}

const TAB_CLASS =
  'relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] leading-tight';

/**
 * Phone navigation: within thumb reach, hidden from the sm breakpoint up. Five
 * places fit a thumb, so anything beyond that goes under "Ещё".
 */
export function BottomTabs({ items }) {
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);

  const overflow = items.length > MAX_TABS;
  const visible = overflow ? items.slice(0, MAX_TABS - 1) : items;
  const rest = overflow ? items.slice(MAX_TABS - 1) : [];
  const restActive = rest.some((item) => item.active);
  const restBadge = rest.reduce((sum, item) => sum + (item.badge || 0), 0);

  return (
    <>
      {moreOpen && (
        <div
          className="glass-bar fixed inset-x-0 z-40 border-t border-city-border bg-white shadow-matte-lg sm:hidden"
          style={{ bottom: 'calc(56px + env(safe-area-inset-bottom))' }}
        >
          {rest.map(({ href, label, fullLabel, icon: Icon, active, badge, onClick }) => (
            <Link
              key={href}
              href={href}
              prefetch={false}
              onClick={(event) => {
                setMoreOpen(false);
                onClick?.(event);
              }}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-12 items-center gap-3 border-b border-city-border px-4 text-[14px] last:border-b-0 ${
                active ? 'font-semibold text-gov-600' : 'text-city-text'
              }`}
            >
              <Icon size={20} aria-hidden="true" />
              <span className="flex-1">{fullLabel ?? label}</span>
              {badge > 0 && (
                <span className="rounded-full bg-rose-600 px-2 text-[12px] font-semibold text-white">
                  {badge}
                </span>
              )}
            </Link>
          ))}
        </div>
      )}
      <nav
        aria-label={t('direction.tabs')}
        className="glass-bar fixed inset-x-0 bottom-0 z-40 flex border-t border-city-border bg-white pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        {visible.map(({ href, label, icon: Icon, active, badge, badgeLabel, onClick }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            onClick={(event) => {
              setMoreOpen(false);
              onClick?.(event);
            }}
            aria-current={active ? 'page' : undefined}
            className={`${TAB_CLASS} ${active ? 'font-semibold text-gov-600' : 'text-city-muted'}`}
          >
            <Icon size={21} aria-hidden="true" />
            <span className="max-w-full truncate">{label}</span>
            <Badge count={badge} label={badgeLabel} />
          </Link>
        ))}
        {overflow && (
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
            className={`${TAB_CLASS} ${restActive ? 'font-semibold text-gov-600' : 'text-city-muted'}`}
          >
            <MoreHorizontal size={21} aria-hidden="true" />
            <span className="max-w-full truncate">{t('direction.more')}</span>
            <Badge count={restBadge} />
          </button>
        )}
      </nav>
    </>
  );
}
