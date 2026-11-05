'use client';

import { useEffect, useRef, useState } from 'react';
import { waitForYmaps } from '../../lib/client/yandexMapLoader';
import { useI18n } from '../../lib/i18n/useI18n';

const PHONE_WIDTH_PX = 640;

/** Phones zoom with two fingers; on-screen buttons only cover the map. */
function mapControls() {
  return window.innerWidth < PHONE_WIDTH_PX ? [] : ['zoomControl'];
}
const OPEN_COLOR = '#dc2626';
const RESOLVED_COLOR = '#94a3b8';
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

    waitForYmaps()
      .then((ymaps) => {
        if (cancelled || mapRef.current) return;
        const map = new ymaps.Map(
          containerRef.current,
          { ...initialViewRef.current, controls: mapControls() },
          { suppressMapOpenBlock: true, yandexMapAutoSwitch: false, autoFitToViewport: 'always' },
        );
        map.events.add('click', (event) => {
          const [lat, lng] = event.get('coords');
          handlersRef.current.onPick?.({ lat, lng });
        });
        // In a form, a finger dragging the map shouldn't trap page scrolling.
        // A tap still places the point.
        if (handlersRef.current.onPick && window.innerWidth < PHONE_WIDTH_PX) {
          map.behaviors.disable('drag');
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
    const { ymaps } = window;
    const map = mapRef.current;
    const objects = [];

    for (const cell of cells) {
      objects.push(
        new ymaps.Circle(
          [[cell.lat, cell.lng], CELL_RADIUS_M],
          { hintContent: t('voice.cellHint', { n: cell.count }) },
          {
            fillColor: '#33415555',
            strokeColor: '#334155',
            strokeOpacity: 0.5,
            strokeWidth: 1,
          },
        ),
      );
    }

    for (const problem of problems) {
      const placemark = new ymaps.Placemark(
        [problem.lat, problem.lng],
        {
          hintContent: t('voice.problemHint', {
            topic: problem.topicName,
            n: problem.appeal_count,
          }),
        },
        {
          preset: 'islands#circleIcon',
          iconColor: problem.status === 'open' ? OPEN_COLOR : RESOLVED_COLOR,
        },
      );
      placemark.events.add('click', () => handlersRef.current.onSelect?.(problem.id));
      objects.push(placemark);
    }

    if (picked) {
      objects.push(
        new ymaps.Placemark([picked.lat, picked.lng], {}, { preset: 'islands#blueDotIcon' }),
      );
    }

    objects.forEach((object) => map.geoObjects.add(object));
    return () => objects.forEach((object) => map.geoObjects.remove(object));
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
