'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Clock3, Layers, ListFilter, Send, X } from 'lucide-react';
import { useI18n } from '../../../lib/i18n/useI18n';
import { ProblemStory } from './PublicFeed';
import { problemStage, publicText, topicLook } from './publicText';
import { FoldBody, FoldButton, useFolded } from '../../ui/Fold';

const YandexMap = dynamic(() => import('../../YandexMap'), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-city-surface2" />,
});

const FILTERS = [
  { id: 'all', key: 'filterAll', icon: ListFilter },
  { id: 'overdue', key: 'filterOverdue', icon: AlertTriangle },
  { id: 'work', key: 'filterWork', icon: Clock3 },
  { id: 'resolved', key: 'filterResolved', icon: CheckCircle2 },
];

const LAYERS = [
  { id: 'pins', key: 'layerPins' },
  { id: 'heatmap', key: 'layerHeat' },
  { id: 'both', key: 'layerBoth' },
];

// How a problem's stage reads on the old CityEye pins: overdue pulses red.
const PIN_SEVERITY = { overdue: 'critical', work: 'high', new: 'medium', resolved: 'low' };

function matches(problem, filterId) {
  const stage = problemStage(problem);
  if (filterId === 'all') return stage !== 'resolved';
  if (filterId === 'work') return stage === 'work' || stage === 'new';
  return stage === filterId;
}

function Pill({ active, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition ${
        active
          ? 'border-gov-600 bg-gov-600 text-white'
          : 'border-city-border bg-white text-city-text hover:border-city-border-hover hover:bg-city-surface2'
      }`}
    >
      {children}
    </button>
  );
}

export default function PublicMap({ direction, overview, onReport, reportHref }) {
  const { lang } = useI18n();
  const [filterId, setFilterId] = useState('all');
  const [layer, setLayer] = useState('both');
  const [selectedId, setSelectedId] = useState(null);
  // On a phone the panel covers much of the map, so it starts folded there.
  const [panelFolded, togglePanel] = useFolded(
    'public-map-panel',
    typeof window !== 'undefined' && window.innerWidth < 640,
  );
  const text = (key, params) => publicText(lang, key, params);

  const problems = useMemo(() => overview?.problems ?? [], [overview]);
  const shown = useMemo(
    () => problems.filter((problem) => matches(problem, filterId)),
    [problems, filterId],
  );
  const openCount = problems.filter((problem) => problem.status === 'open').length;
  const selected = problems.find((problem) => problem.id === selectedId) ?? null;

  const pins = useMemo(
    () =>
      shown.map((problem) => ({
        id: problem.id,
        lat: problem.lat,
        lng: problem.lng,
        category: topicLook(problem.topic).pin,
        severity: PIN_SEVERITY[problemStage(problem)],
        status: problem.status,
        label: `${problem.topicName} · ${publicText(lang, 'appeals', { n: problem.appeal_count })}`,
      })),
    [shown, lang],
  );

  const maxCell = Math.max(1, ...(overview?.cells ?? []).map((cell) => cell.count));
  const heatmapPoints = useMemo(
    () =>
      (overview?.cells ?? []).map((cell, index) => ({
        id: `cell-${index}`,
        lat: cell.lat,
        lng: cell.lng,
        weight: 0.3 + (cell.count / maxCell) * 1.2,
      })),
    [overview, maxCell],
  );

  const selectPin = useCallback((pin) => setSelectedId(pin.id), []);

  return (
    <div className="absolute inset-0">
      <YandexMap
        reports={pins}
        heatmapPoints={heatmapPoints}
        heatmapMode={layer}
        selectedReportId={selectedId}
        onReportSelect={selectPin}
        center={[direction.map_lat, direction.map_lng]}
        zoom={direction.map_zoom}
      />

      <div className="pointer-events-none absolute inset-x-2 bottom-2 z-20 flex flex-col items-center gap-2 sm:inset-x-4 sm:bottom-4">
        {selected && (
          <section
            aria-label={selected.topicName}
            className="glass-strong pointer-events-auto relative max-h-[45dvh] w-full max-w-[640px] overflow-y-auto p-4"
          >
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label={text('close')}
              className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-city-muted hover:bg-city-surface2"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <ProblemStory problem={selected} compact />
          </section>
        )}

        <div
          className={`glass-strong pointer-events-auto w-full p-3 transition-[max-width] duration-300 sm:p-4 ${
            panelFolded ? 'max-w-[560px]' : 'max-w-[1060px]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-city-muted">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500" />
                {text('mapTitle')}
              </p>
              <p className="text-[17px] font-semibold leading-tight text-city-text">
                {overview ? text('inView', { n: openCount }) : '…'}
              </p>
              {overview && !panelFolded && (
                <p className="text-[12px] text-city-muted">
                  {text('appealsInPeriod', { days: overview.days, n: overview.analytics.total })}
                </p>
              )}
            </div>
            <Link
              href={reportHref}
              prefetch={false}
              onClick={onReport}
              className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700 sm:px-5"
            >
              <Send size={16} aria-hidden="true" />
              <span className={panelFolded ? 'hidden sm:inline' : ''}>{text('newAppeal')}</span>
            </Link>
            <FoldButton folded={panelFolded} onToggle={togglePanel} label={text('mapTitle')} />
          </div>

          <FoldBody folded={panelFolded}>
            <div className="flex flex-col gap-2 pt-3 lg:flex-row lg:items-center lg:gap-5">
              <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] lg:flex-wrap">
                {FILTERS.map(({ id, key, icon: Icon }) => (
                  <Pill key={id} active={filterId === id} onClick={() => setFilterId(id)}>
                    <Icon size={14} aria-hidden="true" />
                    {text(key)}
                  </Pill>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] lg:ml-auto">
                <Layers size={16} aria-hidden="true" className="shrink-0 text-city-muted" />
                {LAYERS.map(({ id, key }) => (
                  <Pill key={id} active={layer === id} onClick={() => setLayer(id)}>
                    {text(key)}
                  </Pill>
                ))}
              </div>
            </div>
          </FoldBody>
        </div>
      </div>
    </div>
  );
}
