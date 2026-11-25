'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { PageLayout } from './PageLayout';
import { StatsStrip, usePublicStats } from './StatsStrip';
import { useReportsResource } from './useRouteData';
import { useCurrentPlace, useTerritory } from '../../lib/client/territory';
import { filterByPlace } from '../../lib/placeFilter';
import { kindOf, parseLayers, siteRecords, splitByLayer } from '../../lib/client/mapLayers';

const YandexMap = dynamic(() => import('../YandexMap'), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-[#dfe6df]" />,
});

const STEPS = [
  ['Сообщите', 'Фото и место на карте. Без регистрации.'],
  ['Служба решает в срок', 'Обращение уходит в ответственную службу со сроком.'],
  ['Вы видите результат', 'Статус и фото «после» — по номеру обращения. Вы подтверждаете.'],
];

/** «решено за 1 день / 3 дня / 7 дней»; 0 — «в тот же день». */
function daysText(n) {
  if (n === 0) return 'решено в тот же день';
  const lastTwo = n % 100;
  const last = n % 10;
  const word =
    lastTwo >= 11 && lastTwo <= 14
      ? 'дней'
      : last === 1
        ? 'день'
        : last >= 2 && last <= 4
          ? 'дня'
          : 'дней';
  return `решено за ${n} ${word}`;
}

/** The residents' home: the chosen place at a glance. */
export function HomeOverview() {
  const { stats, loading, error } = usePublicStats();
  const { territory, slug } = useTerritory();
  const { place, territory: placesTerritory } = useCurrentPlace();
  const title = placesTerritory
    ? place && place.name !== placesTerritory.region
      ? `${place.name}, ${placesTerritory.region}`
      : placesTerritory.region
    : null;
  const recent = stats?.recent_resolved ?? [];

  return (
    <PageLayout maxWidth="max-w-[1200px]">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h1 className="min-h-[36px] text-[26px] font-semibold text-city-text sm:text-[28px]">
          {title ?? <span className="sr-only">Обзор</span>}
        </h1>
        {stats?.is_demo_included && (
          <span className="text-[13px] text-city-muted">Есть примеры для показа</span>
        )}
      </div>

      <section aria-label="Цифры за 30 дней" className="mt-4">
        <StatsStrip stats={stats} loading={loading} error={error} />
      </section>

      <section className="mt-8">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[19px] font-semibold text-city-text">Карта</h2>
          <Link
            href="/map"
            className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-city-border bg-white px-4 text-[14px] font-medium text-gov-700 hover:border-gov-600"
          >
            Открыть карту <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <MiniMap territory={territory} slug={slug} place={place} />
      </section>

      {recent.length > 0 && (
        <section className="mt-8">
          <h2 className="text-[19px] font-semibold text-city-text">Недавно решено</h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {recent.map((item) => (
              <li
                key={item.id}
                className="overflow-hidden rounded-[16px] border border-city-border bg-white"
              >
                <img
                  src={item.photo_after}
                  alt={`После: ${item.topic ?? 'проблема'}`}
                  loading="lazy"
                  className="aspect-[4/3] w-full bg-city-surface2 object-cover"
                />
                <div className="p-3 sm:p-4">
                  <div className="text-[15px] font-semibold text-city-text">
                    {item.topic ?? 'Проблема'}
                  </div>
                  {item.district && (
                    <div className="mt-0.5 text-[13px] text-city-muted">{item.district}</div>
                  )}
                  <div className="mt-2 text-[13px] text-emerald-700">{daysText(item.days)}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8 rounded-[16px] border border-city-border bg-white p-5 sm:p-6">
        <h2 className="text-[19px] font-semibold text-city-text">Как это работает</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3">
          {STEPS.map(([head, text], index) => (
            <li key={head} className="flex gap-3">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gov-50 text-[15px] font-semibold text-gov-700"
              >
                {index + 1}
              </span>
              <div>
                <div className="text-[15px] font-semibold text-city-text">{head}</div>
                <p className="mt-0.5 text-[14px] leading-6 text-city-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Link
            href="/report"
            className="inline-flex h-11 items-center justify-center rounded-[10px] bg-gov-600 px-5 text-[15px] font-semibold text-white hover:bg-gov-700"
          >
            Сообщить о проблеме
          </Link>
          <Link
            href="/my"
            className="inline-flex h-11 items-center justify-center rounded-[10px] border border-city-border bg-white px-5 text-[15px] font-medium text-city-text hover:border-gov-600"
          >
            Найти обращение по номеру
          </Link>
        </div>
      </section>
    </PageLayout>
  );
}

/**
 * The map's default layers in a small window. It does not take the scroll or
 * the finger: the whole window is a link to the full map.
 */
function MiniMap({ territory, slug, place }) {
  const { reports, page } = useReportsResource({ limit: 260, view: 'map' });
  const kind = kindOf(territory ?? { slug, module: page?.module });
  const dots = useMemo(() => {
    const layers = parseLayers('', kind);
    const records = filterByPlace([...reports, ...siteRecords(page?.sites)], place);
    const split = splitByLayer(records, kind, undefined, layers);
    return ['sites', 'resolved', 'tasks', 'work'].flatMap((id) =>
      layers.has(id) ? (split[id] ?? []) : [],
    );
  }, [kind, page?.sites, place, reports]);

  return (
    <>
      {/* isolate: the map's own z-indexes stay inside, under the place list. */}
      <div className="relative isolate mt-3 h-[260px] overflow-hidden rounded-[16px] border border-city-border bg-[#dfe6df] sm:h-[340px]">
        {territory && (
          <YandexMap
            key={`${territory.slug}:${place?.id ?? ''}`}
            preview
            markerStyle="dot"
            center={place ? [place.lat, place.lng] : [territory.map_lat, territory.map_lng]}
            zoom={place?.zoom ?? territory.map_zoom}
            // «Вся область»: the stored centre may leave whole towns off-screen.
            fitPoints={!place}
            reports={dots}
            heatmapPoints={[]}
            hotspots={[]}
            heatmapMode="pins"
          />
        )}
        <Link href="/map" aria-label="Открыть карту" className="absolute inset-0 z-10" />
      </div>
      {kind === 'voice' && (
        <p className="mt-2 text-[13px] text-city-muted">Цифра на точке — число обращений</p>
      )}
    </>
  );
}
