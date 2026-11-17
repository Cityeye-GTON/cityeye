'use client';

import Link from 'next/link';
import { ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { SITE_DIRECTION, SITE_HOME } from '../../lib/site';
import { LanguageSwitch } from './LanguageSwitch';

/**
 * The building blocks of a plain government page: a header bar, a tinted
 * title band with breadcrumbs, an "on this page" list, notices and a dark
 * footer. Every public page is put together from these, so they all match.
 */

export function SiteHeader({ children }) {
  return (
    <header className="border-b border-city-border bg-white">
      <div className="mx-auto flex min-h-14 w-full max-w-[960px] items-center gap-3 px-5">
        <Link
          href={SITE_HOME}
          className="flex shrink-0 items-center gap-2 text-[16px] font-semibold text-city-text"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-gov-600 text-[12px] font-bold text-white"
          >
            CE
          </span>
          CityEye
        </Link>
        <div className="ml-auto flex items-center gap-2">
          {children}
          <LanguageSwitch />
        </div>
      </div>
    </header>
  );
}

export function Breadcrumbs({ items, label }) {
  if (!items?.length) return null;
  return (
    <nav aria-label={label} className="text-[13px] text-city-muted">
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={item.label} className="flex items-center gap-1">
              {item.href && !last ? (
                <Link href={item.href} className="hover:text-city-text hover:underline">
                  {item.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className="text-city-text">
                  {item.label}
                </span>
              )}
              {!last && <ChevronRight size={14} aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The tinted band at the top of a page: where you are, what this is, how fresh it is. */
export function PageHero({ breadcrumbs, title, lead, updated, children }) {
  const { t } = useI18n();
  return (
    <section className="bg-gov-50">
      <div className="mx-auto w-full max-w-[960px] px-5 py-8 sm:py-12">
        <Breadcrumbs items={breadcrumbs} label={t('page.breadcrumbs')} />
        <h1 className="mt-4 text-[30px] font-semibold leading-tight tracking-[-0.02em] text-city-text sm:text-[36px]">
          {title}
        </h1>
        {lead && (
          <p className="mt-4 max-w-[640px] text-[17px] leading-7 text-city-text sm:text-[19px]">
            {lead}
          </p>
        )}
        {updated && <p className="mt-4 text-[14px] text-city-muted">{updated}</p>}
        {children}
      </div>
    </section>
  );
}

export function PageBody({ children, className = '' }) {
  return (
    <div className={`mx-auto w-full max-w-[960px] px-5 py-8 sm:py-12 ${className}`}>{children}</div>
  );
}

/** A short list of the sections below, each with a dash, in a grey box. */
export function OnThisPage({ items }) {
  const { t } = useI18n();
  if (!items?.length) return null;
  return (
    <nav aria-label={t('page.onThisPage')} className="rounded-card bg-city-surface2 p-5">
      <div className="text-[15px] font-semibold text-city-text">{t('page.onThisPage')}</div>
      <ul className="mt-3 flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="flex gap-3 text-[15px]">
            <span aria-hidden="true" className="text-city-text">
              —
            </span>
            <a href={`#${item.id}`} className="text-link">
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Section({ id, title, children, className = '' }) {
  return (
    <section id={id} className={`scroll-mt-20 ${className}`}>
      {title && (
        <h2 className="text-[22px] font-semibold tracking-[-0.01em] text-city-text sm:text-[24px]">
          {title}
        </h2>
      )}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const CALLOUT_TONES = {
  info: { box: 'border-city-info-border bg-city-info', icon: Info, iconClass: 'text-gov-600' },
  warning: {
    box: 'border-amber-300 bg-amber-50',
    icon: TriangleAlert,
    iconClass: 'text-amber-700',
  },
};

/** A bordered notice: something to read before going on. */
export function Callout({ tone = 'info', title, children, className = '' }) {
  const style = CALLOUT_TONES[tone] ?? CALLOUT_TONES.info;
  const Icon = style.icon;
  return (
    <div
      role={tone === 'warning' ? 'alert' : 'note'}
      className={`flex gap-3 rounded-lg border p-4 text-[15px] leading-6 text-city-text ${style.box} ${className}`}
    >
      <Icon size={20} aria-hidden="true" className={`mt-0.5 shrink-0 ${style.iconClass}`} />
      <div className="min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        <div className={title ? 'mt-1' : ''}>{children}</div>
      </div>
    </div>
  );
}

/** The dark footer with the same few links on every public page. */
export function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="mt-auto bg-city-footer text-white">
      <div className="mx-auto w-full max-w-[960px] px-5 py-10">
        <div className="text-[18px] font-semibold">CityEye</div>
        <p className="mt-2 max-w-[520px] text-[14px] leading-6 text-zinc-300">
          {t('footer.about')}
        </p>
        <ul className="mt-6 flex flex-col gap-3 text-[15px]">
          {!SITE_DIRECTION && (
            <li>
              <Link href="/" className="hover:underline">
                {t('footer.directions')}
              </Link>
            </li>
          )}
          <li>
            <Link href="/auth/sign-in" className="hover:underline">
              {t('footer.staff')}
            </Link>
          </li>
        </ul>
        <p className="mt-8 border-t border-zinc-700 pt-6 text-[13px] text-zinc-400">
          {t('footer.rights', { year: new Date().getFullYear() })}
        </p>
      </div>
    </footer>
  );
}

/** A whole public page: header, title band, body and footer. */
export function PublicPage({ breadcrumbs, title, lead, updated, narrow = false, children }) {
  return (
    <div className="glass-scope flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="flex-1">
        {title && (
          <PageHero breadcrumbs={breadcrumbs} title={title} lead={lead} updated={updated} />
        )}
        <PageBody>
          <div className={narrow ? 'max-w-[480px]' : ''}>{children}</div>
        </PageBody>
      </main>
      <SiteFooter />
    </div>
  );
}
