'use client';

import Link from 'next/link';
import { LogIn, LogOut, UserRound } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { SITE_HOME } from '../../lib/site';

/**
 * The staff menu on a computer, laid out like an ordinary office program: a
 * light column on the left with the direction, its screens and, at the
 * bottom, who is signed in. Phones keep the bottom menu.
 */
export function SideNav({ title, subtitle, items, account }) {
  const { t } = useI18n();
  const renderItem = (item) => {
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        onClick={item.onClick}
        aria-current={item.active ? 'page' : undefined}
        className={`flex min-h-10 items-center gap-3 rounded-md border-l-[3px] px-3 text-[14px] ${
          item.active
            ? 'border-gov-600 bg-gov-50 font-semibold text-gov-700'
            : 'border-transparent text-city-text hover:bg-city-surface2'
        }`}
      >
        <Icon
          size={18}
          aria-hidden="true"
          className={`shrink-0 ${item.active ? 'text-gov-600' : 'text-city-muted'}`}
        />
        <span className="min-w-0 flex-1 truncate">{item.fullLabel}</span>
        {item.badge > 0 && (
          <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white">
            {item.badge}
            {item.badgeLabel && <span className="sr-only"> {item.badgeLabel}</span>}
          </span>
        )}
      </Link>
    );
  };
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-city-border bg-white lg:flex print:hidden">
      <div className="border-b border-city-border px-5 py-4">
        <Link href={SITE_HOME} className="text-[18px] font-semibold text-gov-700">
          CityEye
        </Link>
        <p className="mt-1 text-[13px] leading-snug text-city-text">{title}</p>
        {subtitle && <p className="text-[12px] leading-snug text-city-muted">{subtitle}</p>}
      </div>

      <nav
        aria-label={t('direction.screens')}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
      >
        {items.filter((item) => !item.secondary).map(renderItem)}
        {items.some((item) => item.secondary) && (
          <div className="mt-auto border-t border-city-border pt-2">
            {items.filter((item) => item.secondary).map(renderItem)}
          </div>
        )}
      </nav>

      <div className="border-t border-city-border p-3">
        {account?.signedIn ? (
          <div className="flex items-center gap-2">
            <UserRound size={18} aria-hidden="true" className="shrink-0 text-city-muted" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-city-muted">{t('account.signedIn')}</p>
              <p className="truncate text-[13px] font-medium text-city-text">{account.name}</p>
            </div>
            <button
              type="button"
              onClick={account.logout}
              aria-label={t('account.signOut')}
              title={t('account.signOut')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-city-border text-city-muted hover:border-gov-600 hover:text-gov-700"
            >
              <LogOut size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <Link
            href="/auth/sign-in"
            prefetch={false}
            className="flex min-h-10 items-center justify-center gap-2 rounded-md bg-gov-600 px-3 text-[14px] font-semibold text-white hover:bg-gov-700"
          >
            <LogIn size={16} aria-hidden="true" />
            {t('account.signIn')}
          </Link>
        )}
      </div>
    </aside>
  );
}
