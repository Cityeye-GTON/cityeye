'use client';

import { useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { LogIn, Plus } from 'lucide-react';
import { getVoiceOverview } from '../../../lib/client/api';
import { useCachedQuery } from '../../../lib/client/useCachedQuery';
import { useI18n } from '../../../lib/i18n/useI18n';
import { KeepAlive } from '../../directions/KeepAlive';
import { useDirectionNav } from '../../directions/DirectionNav';
import { HeaderLogo, HeaderNavLink } from '../../ui/HeaderParts';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import PublicFeed from './PublicFeed';
import PublicReport from './PublicReport';
import { publicText } from './publicText';
import { IS_PUBLIC_SITE, staffSignInUrl } from '../../../lib/site';

const PublicMap = dynamic(() => import('./PublicMap'), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-city-surface2" />,
});

const PERIOD_DAYS = 30;

const NAV = [
  { id: 'map', key: 'navMap' },
  { id: 'feed', key: 'navFeed' },
  { id: 'report', key: 'newAppeal' },
];

/** One header for every screen. Over the map it floats, elsewhere it sits on top. */
/** The territories of the residents' site; switching opens the other one's map. */
function TerritorySwitch({ direction, directions }) {
  const { lang, localized } = useI18n();
  if (!IS_PUBLIC_SITE || !directions || directions.length < 2) return null;
  return (
    <label className="flex min-w-0 items-center">
      <span className="sr-only">{lang === 'kk' ? 'Аумақ' : 'Территория'}</span>
      <select
        value={direction.slug}
        onChange={(event) => {
          window.location.href = `/d/${event.target.value}/map`;
        }}
        className="!w-auto min-w-0 rounded-md border border-city-border bg-white px-2 py-1.5 text-[13px] font-medium text-city-text"
      >
        {directions.map((item) => (
          <option key={item.slug} value={item.slug}>
            {localized(item, 'region')}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PublicHeader({ direction, directions, screenId, floating, demo, nav = NAV }) {
  const { lang, localized } = useI18n();
  const { onLinkClick } = useDirectionNav();
  const href = (id) => `/d/${direction.slug}/${id}`;

  return (
    <header
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 bg-white px-3 py-2 sm:px-5 ${
        floating
          ? 'glass-strong absolute inset-x-2 top-2 z-30 sm:inset-x-4 sm:top-4'
          : 'glass-bar sticky top-0 z-30 border-b border-city-border'
      }`}
    >
      <HeaderLogo />
      <TerritorySwitch direction={direction} directions={directions} />
      <span className="hidden text-[13px] text-city-muted md:inline">
        {IS_PUBLIC_SITE ? localized(direction, 'name') : publicText(lang, 'tagline')}
      </span>

      <nav
        aria-label={lang === 'kk' ? 'Бөлімдер' : 'Разделы'}
        className="order-last flex w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:order-none sm:w-auto"
      >
        {nav.map((item) => (
          <HeaderNavLink
            key={item.id}
            href={href(item.id)}
            active={screenId === item.id}
            onClick={(event) => onLinkClick(event, item.id)}
          >
            {publicText(lang, item.key)}
          </HeaderNavLink>
        ))}
      </nav>

      <div aria-hidden="true" className="flex-1" />
      <Link
        href={staffSignInUrl(direction.slug)}
        prefetch={false}
        aria-label={publicText(lang, 'signIn')}
        className="flex min-h-11 items-center gap-1.5 rounded-md border border-city-border px-3 text-[13px] font-medium text-city-text hover:border-gov-600 hover:text-gov-700"
      >
        <LogIn size={15} aria-hidden="true" />
        <span className="hidden sm:inline">{publicText(lang, 'signIn')}</span>
      </Link>
      <LanguageSwitch />
      {demo && (
        <p
          role="note"
          className="order-last w-full border-t border-amber-200 pt-1.5 text-[12px] leading-snug text-amber-900"
        >
          {publicText(lang, 'demoNotice')}
        </p>
      )}
    </header>
  );
}

/**
 * The residents' site of «Голос района»: a map of the region, a feed of
 * problems and how they are being solved, and a form to send an appeal.
 * Staff sign in and get their workspace instead.
 */
export default function VoicePublicSite({ direction, directions, screenId: rawScreenId }) {
  const screenId = NAV.some((item) => item.id === rawScreenId) ? rawScreenId : 'map';
  const { lang, localized, t } = useI18n();
  const { goTo, onLinkClick } = useDirectionNav();

  const fetcher = useCallback(
    () => getVoiceOverview(direction.slug, PERIOD_DAYS),
    [direction.slug],
  );
  const query = useCachedQuery(`voice:${direction.slug}:${PERIOD_DAYS}`, fetcher, {
    persist: true,
    keepPrevious: true,
  });

  const raw = query.data ?? null;
  const overview = useMemo(() => {
    if (!raw) return null;
    const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
    const topics = byId(raw.topics);
    const services = byId(raw.services);
    const districts = byId(raw.districts);
    return {
      ...raw,
      problems: raw.problems.map((problem) => ({
        ...problem,
        topic: topics.get(problem.topic_id) ?? null,
        topicName: localized(topics.get(problem.topic_id), 'name'),
        serviceName: localized(services.get(problem.service_id), 'name'),
        districtName: localized(districts.get(problem.district_id), 'name'),
      })),
    };
  }, [raw, localized]);

  const onMap = screenId === 'map';

  return (
    <div
      className={onMap ? 'relative h-dvh overflow-hidden' : 'glass-scope flex min-h-dvh flex-col'}
    >
      <PublicHeader
        directions={directions}
        direction={direction}
        screenId={screenId}
        floating={onMap}
        demo={(raw?.demo?.appeals ?? 0) + (raw?.demo?.problems ?? 0) > 0}
      />

      {query.error && !overview && (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
          <p className="text-[14px] text-city-text">{t('common.dataFailed')}</p>
          <button
            type="button"
            onClick={() => query.refresh().catch(() => {})}
            className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px]"
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      <KeepAlive active={onMap}>
        <div className="absolute inset-0">
          <PublicMap
            direction={direction}
            overview={overview}
            onReport={(event) => onLinkClick(event, 'report')}
            reportHref={`/d/${direction.slug}/report`}
          />
        </div>
      </KeepAlive>

      {overview && (
        <>
          <KeepAlive active={screenId === 'feed'}>
            <PublicFeed direction={direction} overview={overview} />
          </KeepAlive>
          <KeepAlive active={screenId === 'report'}>
            <PublicReport
              direction={direction}
              overview={overview}
              onSent={() => query.refresh().catch(() => {})}
              onTrack={() => {
                goTo('feed');
                window.setTimeout(() => document.getElementById('mine')?.scrollIntoView(), 50);
              }}
            />
          </KeepAlive>
        </>
      )}
      {!overview && !query.error && !onMap && (
        <div className="flex-1 animate-pulse bg-city-surface2" aria-busy="true" />
      )}

      {!onMap && (
        <Link
          href={`/d/${direction.slug}/report`}
          prefetch={false}
          onClick={(event) => onLinkClick(event, 'report')}
          aria-label={publicText(lang, 'newAppeal')}
          className={`fixed bottom-5 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-gov-600 text-white shadow-matte-xl hover:bg-gov-700 sm:hidden ${
            screenId === 'report' ? 'hidden' : ''
          }`}
        >
          <Plus size={24} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
