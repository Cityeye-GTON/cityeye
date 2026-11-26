'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Handshake,
  Layers,
  Sparkles,
} from 'lucide-react';
import { AITriagePanel } from '../AITriagePanel';
import { buildGeoHotspotsFromPoints } from '../../lib/client/analytics';
import {
  getAssignedOrgName,
  getReporterName,
  getResponsibleRole,
  isSharedCase,
  REPORT_STATUS_LABEL,
  RESPONSIBILITY_LABEL,
  RESPONSIBILITY_STYLE,
} from '../../lib/client/reportCollaboration';
import { getAIDossier } from '../../lib/client/aiTriage';
import { AppNavbar } from './AppNavbar';
import { StatsStrip, usePublicStats } from './StatsStrip';
import { useCityEye } from './CityEyeProvider';
import { useAnalyticsOverview, useReportsResource } from './useRouteData';
import { IS_PUBLIC_SITE } from '../../lib/site';
import { filterByPlace } from '../../lib/placeFilter';
import { DOT_STAGES, dotStage } from '../../lib/client/yandexMapVisuals';
import { supportable } from '../../lib/client/feed';
import SupportButton from './SupportButton';
import { useCurrentPlace, useTerritory } from '../../lib/client/territory';
import {
  heatPointsFor,
  kindOf,
  layersFor,
  resolveLayers,
  siteRecords,
  splitByLayer,
  storeLayers,
} from '../../lib/client/mapLayers';

// The list puts what burns first; sites after the tasks.
const LIST_ORDER = ['overdue', 'soon', 'new', 'work', 'resolved', 'site'];

// The layers a resident chose, kept in this browser per kind of territory.
const LAYERS_EVENT = 'cityeye-layers';

/** This browser's stored layers; a blocked storage reads as nothing stored. */
function readLayersSnapshot(kind) {
  try {
    return window.localStorage.getItem(`cityeye_layers_${kind}`);
  } catch {
    return null;
  }
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The height of the header stack over the map (the bar and, on the residents'
 * site, the numbers), so the list and the card start below it.
 */
function useStackBottom() {
  const ref = useRef(null);
  const [bottom, setBottom] = useState(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const update = () => setBottom(Math.round(node.getBoundingClientRect().bottom));
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);
  return [ref, bottom];
}

function subscribeLayers(callback) {
  window.addEventListener(LAYERS_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(LAYERS_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

/** A dot's colour and words: a site by its state, a problem or task by its stage. */
function dotLegend(record) {
  if (record?.source === 'waste_site') {
    return {
      id: 'site',
      color: record.dot_color,
      label: record.status_label,
    };
  }
  return DOT_STAGES.find((stage) => stage.id === dotStage(record));
}

function mapHref({ report, layers }) {
  const params = new URLSearchParams();
  if (report) params.set('report', report);
  if (layers) params.set('layers', layers);
  const query = params.toString();
  return query ? `/map?${query}` : '/map';
}

const YandexMap = dynamic(() => import('../YandexMap'), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-[#dfe6df]" />,
});

/**
 * The map's edges the residents' panels cover, [top, right, bottom, left] in
 * pixels: the header with the numbers, the bottom sheet, and on a wide screen
 * the list on the left (shown from lg, 1024 px).
 */
function clearOfPanels() {
  const width = window.innerWidth;
  if (width < 640) return [200, 24, 170, 24];
  if (width < 1024) return [180, 40, 190, 40];
  return [180, 60, 190, 380];
}

const FILTERS = [
  { id: 'all', label: 'Все обращения', color: '#0b4ea2', icon: Sparkles },
  { id: 'priority', label: 'Срочные', color: '#dc2626', icon: CircleAlert },
  { id: 'in_progress', label: 'В работе', color: '#d97706', icon: Clock3 },
  { id: 'shared', label: 'Совместно', color: '#a16207', icon: Handshake },
  { id: 'resolved', label: 'Решено', color: '#16a34a', icon: CheckCircle2 },
];

const MAP_LAYER_MODES = [
  { id: 'pins', label: 'Метки' },
  { id: 'heatmap', label: 'Тепловая карта' },
  { id: 'both', label: 'Оба слоя' },
];

function normalizeSeverityKey(value, status) {
  if (status === 'resolved' || status === 'verified') return 'resolved';
  const source = String(value ?? '').toLowerCase();
  if (source.includes('крит') || source === 'critical') return 'critical';
  if (source.includes('выс') || source === 'high') return 'high';
  if (source.includes('низ') || source === 'low') return 'low';
  return 'medium';
}

function matchesPrimaryFilter(report, filterId) {
  const severity = normalizeSeverityKey(report?.severity, report?.status);
  const status = report?.status ?? 'new';

  if (filterId === 'all') return true;
  if (filterId === 'priority') return severity === 'critical' || severity === 'high';
  if (filterId === 'in_progress')
    return status === 'in_progress' || status === 'waiting_partner' || status === 'triage';
  if (filterId === 'shared') return isSharedCase(report);
  if (filterId === 'resolved') return status === 'resolved' || status === 'verified';
  return true;
}

function sortReports(list) {
  return [...list].sort((left, right) => {
    const rightDate = new Date(right?.created_at ?? 0).getTime();
    const leftDate = new Date(left?.created_at ?? 0).getTime();
    return rightDate - leftDate;
  });
}

function formatRelativeTime(dateString) {
  if (!dateString) return 'Недавно';
  const diff = Date.now() - new Date(dateString).getTime();
  const minutes = Math.max(1, Math.round(diff / 60000));
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.round(hours / 24);
  return `${days} д назад`;
}

function getReportTitle(report) {
  return report?.detected_issue_title || report?.title || report?.type || 'Проблема';
}

function getPrimaryImage(report) {
  // A resolved problem shows the photo «after».
  if (report?.status === 'resolved' && report?.completion_image_url) {
    return report.completion_image_url;
  }
  return report?.image_url || report?.image || null;
}

function getSeverityLabel(report) {
  return (
    {
      critical: 'Критично',
      high: 'Высокий',
      medium: 'Средний',
      low: 'Низкий',
      resolved: 'Решено',
    }[normalizeSeverityKey(report?.severity, report?.status)] ?? 'Средний'
  );
}

function formatReportCount(count) {
  const lastTwo = count % 100;
  const last = count % 10;
  const word =
    lastTwo >= 11 && lastTwo <= 14
      ? 'обращений'
      : last === 1
        ? 'обращение'
        : last >= 2 && last <= 4
          ? 'обращения'
          : 'обращений';
  return `${count} ${word} в обзоре`;
}

function SeverityBadge({ report }) {
  const level = normalizeSeverityKey(report?.severity, report?.status);
  const color =
    {
      critical: '#dc2626',
      high: '#d97706',
      medium: '#2563eb',
      low: '#0b4ea2',
      resolved: '#16a34a',
    }[level] ?? '#64748b';

  return (
    <span
      className="inline-flex items-center rounded-full border px-2.5 py-1.5 text-[11px] font-bold shadow-sm"
      style={{ background: `${color}14`, borderColor: `${color}26`, color }}
    >
      {getSeverityLabel(report)}
    </span>
  );
}

export default function MapPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useCityEye();
  const { reports, page, loading } = useReportsResource({ limit: 260, view: 'map' });
  const { territory, slug } = useTerritory();
  const { place } = useCurrentPlace();
  const { analyticsOverview } = useAnalyticsOverview();
  const publicStats = usePublicStats({ enabled: IS_PUBLIC_SITE });
  const [stackRef, stackBottom] = useStackBottom();
  // Below the header stack; until measured, where the bar alone ends.
  const belowStack = (fallback) => ({ top: stackBottom ? stackBottom + 12 : fallback });
  const [activeFilter, setActiveFilter] = useState('all');
  const [listOpen, setListOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const [mapLayerMode, setMapLayerMode] = useState(
    user?.role === 'government' || user?.role === 'business' ? 'both' : 'pins',
  );

  const selectedReportId = searchParams.get('report');
  const layersParam = searchParams.get('layers');

  // Residents' layers: the link `?layers=` first, then this browser's choice, then the defaults.
  const kind = kindOf(territory ?? { slug, module: page?.module });
  const storedLayers = useSyncExternalStore(
    subscribeLayers,
    () => readLayersSnapshot(kind),
    () => null,
  );
  const layers = useMemo(
    () =>
      resolveLayers(layersParam === null ? '' : `?layers=${layersParam}`, kind, {
        getItem: () => storedLayers,
      }),
    [kind, layersParam, storedLayers],
  );
  const layerList = layersFor(kind);

  // Everything the residents' map can draw: the reports and, for waste, the sites.
  const allRecords = useMemo(
    () => (IS_PUBLIC_SITE ? [...reports, ...siteRecords(page?.sites)] : reports),
    [page?.sites, reports],
  );
  // Dots, layer counts and the list: only the chosen place, as the numbers
  // above count it (lib/placeFilter). A link to a report elsewhere still opens.
  const records = useMemo(
    () => (IS_PUBLIC_SITE ? filterByPlace(allRecords, place) : allRecords),
    [allRecords, place],
  );
  const byLayer = useMemo(
    () => splitByLayer(records, kind, undefined, layers),
    [kind, layers, records],
  );
  const visibleDots = useMemo(
    () =>
      // Sites and resolved first: tasks and open problems are drawn on top of them.
      ['sites', 'resolved', 'tasks', 'work'].flatMap((id) =>
        layers.has(id) ? (byLayer[id] ?? []) : [],
      ),
    [byLayer, layers],
  );
  const publicHeat = useMemo(
    () => (layers.has('heat') ? heatPointsFor(records, kind) : []),
    [kind, layers, records],
  );

  function toggleLayer(id) {
    const next = new Set(layers);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    storeLayers(kind, next, browserStorage());
    window.dispatchEvent(new Event(LAYERS_EVENT));
    // A shared link keeps up with the choice.
    if (layersParam !== null) {
      router.replace(mapHref({ report: searchParams.get('report'), layers: [...next].join(',') }), {
        scroll: false,
      });
    }
  }

  const filteredReports = useMemo(
    () =>
      IS_PUBLIC_SITE
        ? visibleDots
        : sortReports(reports.filter((report) => matchesPrimaryFilter(report, activeFilter))),
    [activeFilter, reports, visibleDots],
  );

  const selectedReport = useMemo(
    () =>
      filteredReports.find((report) => String(report.id) === String(selectedReportId)) ||
      allRecords.find((report) => String(report.id) === String(selectedReportId)) ||
      null,
    [allRecords, filteredReports, selectedReportId],
  );
  const isSite = selectedReport?.source === 'waste_site';

  const filteredReportIds = useMemo(
    () => new Set(filteredReports.map((report) => String(report.id))),
    [filteredReports],
  );

  const filteredHeatmapPoints = useMemo(() => {
    // On the residents' site the heat is its own layer (see mapLayers).
    if (IS_PUBLIC_SITE) return publicHeat;
    const points =
      analyticsOverview?.geo_heatmap_points ?? analyticsOverview?.geoHeatmapPoints ?? [];
    if (!Array.isArray(points)) return [];
    return points.filter((point) => filteredReportIds.has(String(point.id)));
  }, [analyticsOverview, filteredReportIds, publicHeat]);

  const filteredHotspots = useMemo(
    () => buildGeoHotspotsFromPoints(filteredHeatmapPoints),
    [filteredHeatmapPoints],
  );
  useEffect(() => {
    // Wait for the data: a link to a report is not dropped while it loads.
    if (!selectedReportId || loading || allRecords.length === 0) return;
    const exists = allRecords.some((report) => String(report.id) === String(selectedReportId));
    if (!exists) {
      router.replace(mapHref({ layers: layersParam }));
    }
  }, [allRecords, layersParam, loading, router, selectedReportId]);

  function selectReport(report) {
    router.replace(mapHref({ report: String(report.id), layers: layersParam }), { scroll: false });
  }

  function clearSelectedReport() {
    router.replace(mapHref({ layers: layersParam }), { scroll: false });
  }

  return (
    <div className="glass-shell h-[100dvh] min-h-[100svh] bg-[#dfe6df]">
      <main className="absolute inset-0">
        <YandexMap
          key={`${territory?.slug ?? 'map'}:${place?.id ?? ''}`}
          markerStyle={IS_PUBLIC_SITE ? 'dot' : 'pin'}
          center={
            place
              ? [place.lat, place.lng]
              : territory
                ? [territory.map_lat, territory.map_lng]
                : undefined
          }
          zoom={place?.zoom ?? territory?.map_zoom}
          // Residents with «Вся область»: open on all the dots, not the stored centre.
          fitPoints={IS_PUBLIC_SITE && !place ? clearOfPanels : false}
          reports={filteredReports}
          heatmapPoints={filteredHeatmapPoints}
          // Hotspot captions belong to the staff view; residents see the heat itself.
          hotspots={IS_PUBLIC_SITE ? [] : filteredHotspots}
          // Residents switch dots and heat apart: dots are already chosen by layer.
          heatmapMode={IS_PUBLIC_SITE ? (layers.has('heat') ? 'both' : 'pins') : mapLayerMode}
          selectedReportId={selectedReportId}
          onReportSelect={selectReport}
        />
      </main>

      <div
        ref={stackRef}
        className="pointer-events-none absolute inset-x-2 top-2 z-30 flex flex-col items-start gap-2 sm:inset-x-4 sm:top-4"
      >
        <div className="pointer-events-auto w-full">
          <AppNavbar floating />
        </div>
        {IS_PUBLIC_SITE && (
          <div className="pointer-events-auto max-w-full shadow-[0_8px_28px_rgba(15,23,42,0.1)] rounded-[16px]">
            <StatsStrip
              compact
              stats={publicStats.stats}
              loading={publicStats.loading}
              error={publicStats.error}
            />
          </div>
        )}
      </div>

      {/* The residents' list next to the map: what is found, the most urgent first. */}
      {IS_PUBLIC_SITE && (
        <aside
          style={belowStack(96)}
          className={`absolute left-4 z-20 hidden w-[340px] flex-col ${listOpen && filteredReports.length > 0 ? 'bottom-[176px]' : ''} overflow-hidden rounded-[16px] border border-city-border bg-white shadow-[0_8px_28px_rgba(15,23,42,0.12)] lg:flex`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-city-border px-4 py-3">
            <div className="text-[15px] font-semibold text-city-text">
              Найдено: {filteredReports.length}
            </div>
            <button
              type="button"
              onClick={() => setListOpen((value) => !value)}
              aria-expanded={listOpen}
              className="h-8 rounded-[10px] border border-city-border px-3 text-[13px] text-city-muted hover:border-gov-600 hover:text-city-text"
            >
              {listOpen ? 'Свернуть' : 'Список'}
            </button>
          </div>
          {listOpen && filteredReports.length === 0 && (
            <p className="px-4 py-3 text-[13px] text-city-muted">
              {loading ? 'Загрузка…' : 'Нет точек. Включите слой ниже.'}
            </p>
          )}
          {listOpen && filteredReports.length > 0 && (
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {[...filteredReports]
                .sort(
                  (a, b) =>
                    LIST_ORDER.indexOf(dotLegend(a).id) - LIST_ORDER.indexOf(dotLegend(b).id) ||
                    (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0),
                )
                .slice(0, 200)
                .map((report) => {
                  const stage = dotLegend(report);
                  const selected = String(report.id) === String(selectedReportId);
                  return (
                    <li key={report.id} className="border-b border-city-border last:border-b-0">
                      <button
                        type="button"
                        onClick={() => selectReport(report)}
                        className={`flex w-full items-start gap-3 px-4 py-3 text-left ${selected ? 'bg-gov-50' : 'hover:bg-city-surface2'}`}
                      >
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: stage.color }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium text-city-text">
                            {getReportTitle(report)}
                          </span>
                          {report.address && (
                            <span className="block truncate text-[12px] text-city-muted">
                              {report.address}
                            </span>
                          )}
                          <span className="mt-0.5 block text-[12px]" style={{ color: stage.color }}>
                            {stage.one ?? stage.label}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          )}
        </aside>
      )}

      {/* One panel, two even rows: what is shown and the main action; then filters and layers. */}
      <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] left-2 right-2 z-20 sm:bottom-4 sm:left-4 sm:right-4 lg:left-1/2 lg:w-[min(1060px,calc(100%-40px))] lg:-translate-x-1/2">
        <div className="rounded-[16px] border border-city-border bg-white p-3 shadow-[0_8px_28px_rgba(15,23,42,0.12)] sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              {IS_PUBLIC_SITE ? (
                <div className="truncate text-[16px] font-semibold text-city-text">
                  {(territory ? (place?.name ?? territory.region) : null) ?? 'Карта'}
                  {visibleDots.some((report) => report.is_demo) && (
                    <span className="ml-2 text-[12px] font-normal text-city-muted">примеры</span>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 text-[12px] text-city-muted">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                    />
                    <span className="truncate">Алматы</span>
                  </div>
                  <div className="truncate text-[16px] font-semibold text-city-text">
                    {formatReportCount(filteredReports.length).replace(' в обзоре', '')}
                    {filteredReports.some((report) => report.is_demo) && (
                      <span className="ml-2 text-[12px] font-normal text-city-muted">примеры</span>
                    )}
                  </div>
                </>
              )}
              {IS_PUBLIC_SITE && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-city-muted">
                  {Object.values(
                    visibleDots.reduce((groups, report) => {
                      const legend = dotLegend(report);
                      const key = `${legend.color}|${legend.label}`;
                      groups[key] = groups[key] ?? { ...legend, key, count: 0 };
                      groups[key].count += 1;
                      return groups;
                    }, {}),
                  ).map((entry) => (
                    <span key={entry.key} className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: entry.color }}
                      />
                      {entry.label} ({entry.count})
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => router.push('/report')}
              className="inline-flex h-10 shrink-0 items-center rounded-[10px] bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700"
            >
              Подать обращение
            </button>
          </div>

          {IS_PUBLIC_SITE ? (
            <div className="mt-3 border-t border-city-border pt-3">
              <button
                type="button"
                onClick={() => setLayersOpen((value) => !value)}
                aria-expanded={layersOpen}
                className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-city-border bg-white px-3 text-[13px] font-medium text-city-text hover:border-gov-600 md:hidden"
              >
                <Layers size={14} strokeWidth={2.2} color="#0b4ea2" />
                Слои
              </button>
              <fieldset
                aria-label="Слои карты"
                className={`${layersOpen ? 'mt-2 flex' : 'hidden'} flex-col gap-1 md:mt-0 md:flex md:flex-row md:flex-wrap md:items-center md:gap-2`}
              >
                {layerList.map((layer) => {
                  const on = layers.has(layer.id);
                  const count = layer.id === 'heat' ? null : (byLayer[layer.id]?.length ?? 0);
                  return (
                    <label
                      key={layer.id}
                      data-layer={layer.id}
                      className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-[13px] font-medium ${
                        on
                          ? 'border-gov-600 bg-gov-50 text-city-text'
                          : 'border-city-border bg-white text-city-text hover:border-gov-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggleLayer(layer.id)}
                        className="h-4 w-4 accent-[#0b4ea2]"
                      />
                      {layer.label}
                      {count !== null && (
                        <span className="text-city-muted" data-count>
                          {count}
                        </span>
                      )}
                    </label>
                  );
                })}
              </fieldset>
            </div>
          ) : (
            <div className="mt-3 flex flex-col gap-2 border-t border-city-border pt-3 md:flex-row md:items-center md:justify-between">
              <div
                role="group"
                aria-label="Фильтр"
                className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] sm:mx-0 sm:px-0"
              >
                {FILTERS.map((filter) => {
                  const Icon = filter.icon;
                  const active = activeFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveFilter(filter.id)}
                      className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] border px-3 text-[13px] font-medium ${
                        active
                          ? 'border-gov-600 bg-gov-600 text-white'
                          : 'border-city-border bg-white text-city-text hover:border-gov-600'
                      }`}
                    >
                      <Icon size={14} strokeWidth={2.2} color={active ? '#ffffff' : filter.color} />
                      {filter.label}
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="Слои карты"
                className="inline-flex h-9 shrink-0 self-start overflow-hidden rounded-[10px] border border-city-border md:self-auto"
              >
                {MAP_LAYER_MODES.map((mode, index) => {
                  const active = mapLayerMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMapLayerMode(mode.id)}
                      className={`whitespace-nowrap px-3 text-[13px] font-medium ${
                        index > 0 ? 'border-l border-city-border' : ''
                      } ${active ? 'bg-gov-600 text-white' : 'bg-white text-city-text hover:bg-city-surface2'}`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedReport ? (
        <>
          <div style={belowStack(92)} className="absolute right-5 z-20 hidden w-[390px] lg:block">
            <div
              style={{ maxHeight: `calc(100vh - ${(stackBottom ?? 92) + 32}px)` }}
              className="overflow-y-auto rounded-lg border border-city-border bg-white p-5 shadow-matte-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold text-city-subtle">
                    {isSite ? 'Площадка' : 'Выбранное обращение'}
                  </div>
                  <div className="mt-1 text-[20px] font-bold leading-[1.15] text-city-text">
                    {getReportTitle(selectedReport)}
                  </div>
                  <div className="mt-1 text-[12px] text-city-muted">
                    {selectedReport.address || territory?.region || ''} ·{' '}
                    {formatRelativeTime(selectedReport.created_at ?? selectedReport.status_at)}
                  </div>
                </div>
                <button
                  onClick={clearSelectedReport}
                  className="glass-button-secondary px-3 py-2 text-[12px]"
                >
                  Закрыть
                </button>
              </div>

              {getPrimaryImage(selectedReport) ? (
                <img
                  src={getPrimaryImage(selectedReport)}
                  alt={getReportTitle(selectedReport)}
                  className="mt-4 h-[200px] w-full rounded-2xl border border-city-border object-cover"
                />
              ) : null}

              {isSite ? (
                <div className="mt-4">
                  <SiteStatusChip site={selectedReport} />
                </div>
              ) : null}

              <div className={isSite ? 'hidden' : 'mt-4 flex flex-wrap gap-2'}>
                <SeverityBadge report={selectedReport} />
                <span className="glass-chip">
                  {REPORT_STATUS_LABEL[selectedReport.status] ?? 'Новый'}
                </span>
                {/* «Акимат / Подрядчик» is the old staff split; residents see «Исполнитель» below. */}
                <span
                  className={`${IS_PUBLIC_SITE ? 'hidden' : 'inline-flex'} items-center rounded-full px-2.5 py-1.5 text-[11px] font-bold`}
                  style={{
                    background: (
                      RESPONSIBILITY_STYLE[getResponsibleRole(selectedReport)] ??
                      RESPONSIBILITY_STYLE.government
                    ).bg,
                    border: `1px solid ${(RESPONSIBILITY_STYLE[getResponsibleRole(selectedReport)] ?? RESPONSIBILITY_STYLE.government).border}`,
                    color: (
                      RESPONSIBILITY_STYLE[getResponsibleRole(selectedReport)] ??
                      RESPONSIBILITY_STYLE.government
                    ).color,
                  }}
                >
                  {RESPONSIBILITY_LABEL[getResponsibleRole(selectedReport)]}
                </span>
              </div>

              {supportable(selectedReport) ? (
                <SupportButton
                  key={selectedReport.id}
                  className="mt-4"
                  problemId={selectedReport.problem_id}
                  count={selectedReport.support_count ?? 0}
                  closed={selectedReport.status === 'resolved'}
                />
              ) : null}

              <div className={isSite ? 'hidden' : 'mt-4 grid grid-cols-2 gap-2'}>
                <InfoCard label="Источник" value={getReporterName(selectedReport)} />
                <InfoCard
                  label="Исполнитель"
                  value={getAssignedOrgName(selectedReport) || 'Назначается акиматом'}
                />
              </div>

              {/* The photo-analysis summary belongs to the old reports, not to residents. */}
              {!IS_PUBLIC_SITE && getAIDossier(selectedReport)?.hasTriage ? (
                <div className="mt-4">
                  <AITriagePanel data={selectedReport} compact title="Сводка" />
                </div>
              ) : null}

              <div className="mt-4 flex gap-2">
                <button
                  onClick={() => router.push('/report')}
                  className="glass-button-secondary flex-1 px-4 py-3 text-[13px]"
                >
                  Новое обращение
                </button>
                {user?.role === 'government' || user?.role === 'business' ? (
                  <button
                    onClick={() => router.push(user?.role === 'business' ? '/contractor' : '/gov')}
                    className="glass-button-primary flex-1 px-4 py-3 text-[13px]"
                  >
                    Открыть кабинет <ArrowRight size={14} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div style={belowStack(88)} className="absolute inset-x-4 z-20 lg:hidden">
            <div className="rounded-lg border border-city-border bg-white  p-4 shadow-matte-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-city-subtle">Выбрано на карте</div>
                  <div className="mt-1 truncate text-[16px] font-bold text-city-text">
                    {getReportTitle(selectedReport)}
                  </div>
                  <div className="mt-1 text-[12px] text-city-muted">
                    {selectedReport.address || territory?.region || ''}
                  </div>
                </div>
                <button
                  onClick={clearSelectedReport}
                  className="glass-button-secondary px-3 py-2 text-[12px]"
                >
                  Закрыть
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {isSite ? (
                  <SiteStatusChip site={selectedReport} />
                ) : (
                  <>
                    <SeverityBadge report={selectedReport} />
                    <span className="glass-chip">
                      {REPORT_STATUS_LABEL[selectedReport.status] ?? 'Новый'}
                    </span>
                  </>
                )}
              </div>
              {supportable(selectedReport) ? (
                <SupportButton
                  key={selectedReport.id}
                  className="mt-3"
                  problemId={selectedReport.problem_id}
                  count={selectedReport.support_count ?? 0}
                  closed={selectedReport.status === 'resolved'}
                />
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SiteStatusChip({ site }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[12px] font-semibold"
      style={{ borderColor: `${site.dot_color}40`, color: site.dot_color }}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 rounded-full"
        style={{ background: site.dot_color }}
      />
      {site.status_label}
    </span>
  );
}

function InfoCard({ label, value }) {
  return (
    <div className="rounded-xl border border-city-border bg-city-surface2/90 px-3 py-2.5">
      <div className="mb-[5px] text-[10px] font-bold text-city-subtle">{label}</div>
      <div className="text-[13px] font-semibold leading-[1.5] text-city-text">{value}</div>
    </div>
  );
}
