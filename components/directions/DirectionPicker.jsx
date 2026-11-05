'use client';

import Link from 'next/link';
import { ArrowRight, MapPin, MessagesSquare, Trash2, Layers } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { useCityEye } from '../app/CityEyeProvider';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { useDirections } from './useDirections';

const MODULE_ICONS = {
  waste_sites: Trash2,
  district_voice: MessagesSquare,
};

function DirectionCard({ direction }) {
  const Icon = MODULE_ICONS[direction.module] ?? Layers;
  const { localized } = useI18n();

  return (
    <Link
      href={`/d/${direction.slug}`}
      className="group flex items-center gap-4 rounded-2xl border border-city-border bg-white p-5 shadow-sm transition hover:border-city-border-hover hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gov-600"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-city-surface2 text-city-text">
        <Icon size={22} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold text-city-text">
          {localized(direction, 'name')}
        </span>
        <span className="mt-1 flex items-center gap-1 text-[13px] text-city-muted">
          <MapPin size={13} aria-hidden="true" />
          {localized(direction, 'region')}
        </span>
      </span>
      <ArrowRight
        size={18}
        aria-hidden="true"
        className="shrink-0 text-city-subtle transition group-hover:translate-x-0.5 group-hover:text-city-text"
      />
    </Link>
  );
}

export default function DirectionPicker() {
  const { items, loading, error, retry } = useDirections();
  const { t } = useI18n();
  const { user, logout } = useCityEye();
  const signedIn = Boolean(user && !user.demo);

  return (
    <main className="flex min-h-screen flex-col items-center bg-city-bg px-5 py-12 sm:py-20">
      <div className="w-full max-w-[560px]">
        <div className="flex items-center justify-between">
          <div className="text-[15px] font-bold tracking-[-0.3px] text-city-text">CityEye</div>
          <LanguageSwitch />
        </div>
        <h1 className="mt-6 text-[24px] font-bold tracking-[-0.02em] text-city-text">
          {t('picker.title')}
        </h1>
        <p className="mt-2 text-[14px] leading-6 text-city-muted">{t('picker.intro')}</p>

        <div className="mt-8 flex flex-col gap-3">
          {loading &&
            [0, 1].map((key) => (
              <div
                key={key}
                className="h-[90px] animate-pulse rounded-2xl border border-city-border bg-white"
              />
            ))}

          {error && (
            <div role="alert" className="rounded-2xl border border-city-border bg-white p-5">
              <div className="text-[14px] font-semibold text-city-text">{t('picker.failed')}</div>
              <button
                type="button"
                onClick={retry}
                className="glass-button-secondary mt-3 px-4 py-2 text-[13px]"
              >
                {t('common.retry')}
              </button>
            </div>
          )}

          {!loading && !error && items.length === 0 && (
            <div className="rounded-2xl border border-city-border bg-white p-5 text-[14px] text-city-muted">
              {t('picker.empty')}
            </div>
          )}

          {items.map((direction) => (
            <DirectionCard key={direction.slug} direction={direction} />
          ))}
        </div>

        <Link
          href="/map"
          className="mt-8 inline-block text-[13px] text-city-muted underline underline-offset-4 hover:text-city-text"
        >
          {t('picker.legacy')}
        </Link>

        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-city-muted">
          {signedIn ? (
            <>
              <span className="break-all">{user.email}</span>
              <button
                type="button"
                onClick={logout}
                className="min-h-11 underline underline-offset-4 hover:text-city-text"
              >
                {t('picker.signOut')}
              </button>
            </>
          ) : (
            <Link
              href="/auth/sign-in"
              className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-city-text"
            >
              {t('picker.signIn')}
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
