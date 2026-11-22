'use client';

import Link from 'next/link';
import { useI18n } from '../../lib/i18n/useI18n';
import { SITE_HOME } from '../../lib/site';

/**
 * The staff menu on a computer: a dark blue column on the left with the
 * product name, the direction and its screens. Phones keep the bottom menu.
 */
export function SideNav({ title, subtitle, items }) {
  const { t } = useI18n();
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col bg-[#0f1e3d] text-white lg:flex print:hidden">
      <Link
        href={SITE_HOME}
        className="block px-6 pb-5 pt-6 text-[20px] font-semibold tracking-[-0.01em] text-white"
      >
        CityEye
      </Link>
      <div className="mx-4 mb-4 rounded-lg bg-white/5 px-3 py-2.5">
        <p className="text-[13px] font-semibold leading-snug text-white">{title}</p>
        {subtitle && <p className="mt-0.5 text-[12px] leading-snug text-slate-300">{subtitle}</p>}
      </div>
      <nav
        aria-label={t('direction.screens')}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 pb-6"
      >
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-[14px] transition ${
                item.active
                  ? 'bg-gov-600 font-semibold text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon size={18} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{item.fullLabel}</span>
              {item.badge > 0 && (
                <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
