'use client';

import Link from 'next/link';
import { ArrowRight, MapPin, MessagesSquare, Trash2, Layers } from 'lucide-react';
import { useI18n } from '../../lib/i18n/useI18n';
import { useCityEye } from '../app/CityEyeProvider';
import { Button } from '../ui/Button';
import { Callout, PageBody, PageHero, SiteFooter, SiteHeader } from '../ui/PageParts';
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
      className="group flex items-center gap-4 rounded-card border border-city-border bg-white p-5 transition hover:border-gov-600"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gov-50 text-gov-600">
        <Icon size={22} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] font-semibold text-gov-700 group-hover:underline">
          {localized(direction, 'name')}
        </span>
        <span className="mt-1 flex items-center gap-1 text-[14px] text-city-muted">
          <MapPin size={14} aria-hidden="true" />
          {localized(direction, 'region')}
        </span>
      </span>
      <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-gov-600" />
    </Link>
  );
}

export default function DirectionPicker() {
  const { items, loading, error, retry } = useDirections();
  const { t } = useI18n();
  const { user, logout } = useCityEye();
  const signedIn = Boolean(user && !user.demo);

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <SiteHeader />
      <main className="flex-1">
        <PageHero
          breadcrumbs={[{ label: t('page.home') }]}
          title={t('picker.title')}
          lead={t('picker.intro')}
        />
        <PageBody className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            {loading &&
              [0, 1].map((key) => (
                <div
                  key={key}
                  className="h-[88px] animate-pulse rounded-card bg-city-surface2"
                />
              ))}

            {error && (
              <Callout tone="warning" title={t('picker.failed')}>
                <Button variant="outline" size="sm" className="mt-2" onClick={retry}>
                  {t('common.retry')}
                </Button>
              </Callout>
            )}

            {!loading && !error && items.length === 0 && (
              <Callout>{t('picker.empty')}</Callout>
            )}

            {items.map((direction) => (
              <DirectionCard key={direction.slug} direction={direction} />
            ))}
          </div>

          <Callout>{t('picker.residents')}</Callout>

          <div className="flex flex-col gap-3 rounded-card bg-city-surface2 p-5 sm:flex-row sm:items-center">
            {signedIn ? (
              <>
                <span className="min-w-0 flex-1 break-all text-[15px] text-city-text">
                  {user.email}
                </span>
                <Button variant="outline" onClick={logout}>
                  {t('picker.signOut')}
                </Button>
              </>
            ) : (
              <Button href="/auth/sign-in">{t('picker.signIn')}</Button>
            )}
          </div>

          <Link href="/map" className="text-link self-start text-[14px]">
            {t('picker.legacy')}
          </Link>
        </PageBody>
      </main>
      <SiteFooter />
    </div>
  );
}
