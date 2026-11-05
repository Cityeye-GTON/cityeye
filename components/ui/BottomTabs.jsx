'use client';

import Link from 'next/link';
import { useI18n } from '../../lib/i18n/useI18n';

/** Phone navigation: within thumb reach, hidden from the sm breakpoint up. */
export function BottomTabs({ items }) {
  const { t } = useI18n();

  return (
    <nav
      aria-label={t('direction.tabs')}
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-city-border bg-white pb-[env(safe-area-inset-bottom)] sm:hidden"
    >
      {items.map(({ href, label, icon: Icon, active, badge, onClick }) => (
        <Link
          key={href}
          href={href}
          prefetch={false}
          onClick={onClick}
          aria-current={active ? 'page' : undefined}
          className={`relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] leading-tight ${
            active ? 'font-semibold text-gov-600' : 'text-city-muted'
          }`}
        >
          <Icon size={21} aria-hidden="true" />
          <span className="max-w-full truncate">{label}</span>
          {badge > 0 && (
            <span className="absolute left-1/2 top-1 ml-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-semibold text-white">
              {badge}
              <span className="sr-only"> {t('direction.overdueBadge')}</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
