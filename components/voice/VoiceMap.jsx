'use client';

import { useEffect, useRef, useState } from 'react';
import { createMap } from '../../lib/client/mapEngine';
import { useI18n } from '../../lib/i18n/useI18n';

const PHONE_WIDTH_PX = 640;
const OPEN_COLOR = '#dc2626';
const RESOLVED_COLOR = '#94a3b8';
const PICKED_COLOR = '#0b4ea2';
const CELL_RADIUS_M = 250;

export default function VoiceMap({
  center,
  zoom,
  problems = [],
  cells = [],
  picked,
  onPick,
  onSelect,
}) {
  const { t } = useI18n();
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const initialViewRef = useRef({ center, zoom });
  const handlersRef = useRef({ onPick, onSelect });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    handlersRef.current = { onPick, onSelect };
  }, [onPick, onSelect]);

  useEffect(() => {
    let cancelled = false;

    createMap(containerRef.current, initialViewRef.current)
      .then((map) => {
        if (cancelled) {
          map.destroy();
          return;
        }
        map.onClick((point) => handlersRef.current.onPick?.(point));
        // In a form, a finger dragging the map shouldn't trap page scrolling.
        // A tap still places the point.
        if (handlersRef.current.onPick && window.innerWidth < PHONE_WIDTH_PX) {
          map.disableDrag();
        }
        mapRef.current = map;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current) return undefined;
    const map = mapRef.current;
    const objects = [];

    for (const cell of cells) {
      objects.push(
        map.circle({
          lat: cell.lat,
          lng: cell.lng,
          radius: CELL_RADIUS_M,
          fill: '#33415555',
          stroke: '#33415580',
          hint: t('voice.cellHint', { n: cell.count }),
        }),
      );
    }

    for (const problem of problems) {
      objects.push(
        map.dot({
          lat: problem.lat,
          lng: problem.lng,
          color: problem.status === 'open' ? OPEN_COLOR : RESOLVED_COLOR,
          hint: t('voice.problemHint', { topic: problem.topicName, n: problem.appeal_count }),
          onClick: () => handlersRef.current.onSelect?.(problem.id),
        }),
      );
    }

    if (picked) {
      objects.push(
        map.dot({ lat: picked.lat, lng: picked.lng, color: PICKED_COLOR, selected: true }),
      );
    }

    return () => objects.forEach((object) => object.remove());
  }, [ready, problems, cells, picked, t]);

  return (
    <div className="relative h-full w-full bg-city-surface2">
      <div ref={containerRef} className="h-full w-full" />
      {failed && (
        <div
          role="alert"
          className="absolute inset-0 flex items-center justify-center p-6 text-center text-[14px] text-city-muted"
        >
          {t('voice.mapFailed')}
        </div>
      )}
    </div>
  );
}
