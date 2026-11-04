'use client';

import { useEffect, useRef, useState } from 'react';
import { waitForYmaps } from '../../lib/client/yandexMapLoader';
import { describeSiteStatus } from '../../lib/waste/rules';

const PHONE_WIDTH_PX = 640;

/** Phones zoom with two fingers; on-screen buttons only cover the map. */
function mapControls() {
  return window.innerWidth < PHONE_WIDTH_PX ? [] : ['zoomControl'];
}

export default function SiteMap({ center, zoom, sites, settings, selectedId, onSelect }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const initialViewRef = useRef({ center, zoom });
  const onSelectRef = useRef(onSelect);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    let cancelled = false;

    waitForYmaps()
      .then((ymaps) => {
        if (cancelled || mapRef.current) return;
        mapRef.current = new ymaps.Map(
          containerRef.current,
          { ...initialViewRef.current, controls: mapControls() },
          { suppressMapOpenBlock: true, yandexMapAutoSwitch: false, autoFitToViewport: 'always' },
        );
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

    const placemarks = sites.map((site) => {
      const status = describeSiteStatus(site, settings);
      const placemark = new ymaps.Placemark(
        [site.lat, site.lng],
        { hintContent: `${site.address}: ${status.label}${status.stale ? ' (устарел)' : ''}` },
        {
          preset: site.id === selectedId ? 'islands#dotIcon' : 'islands#circleIcon',
          iconColor: status.color,
        },
      );
      placemark.events.add('click', () => onSelectRef.current?.(site.id));
      map.geoObjects.add(placemark);
      return placemark;
    });

    return () => {
      placemarks.forEach((placemark) => map.geoObjects.remove(placemark));
    };
  }, [ready, sites, settings, selectedId]);

  // Keep the chosen site in view when it's picked from a list or by location.
  useEffect(() => {
    const site = sites.find((item) => item.id === selectedId);
    if (ready && site) mapRef.current?.panTo([site.lat, site.lng], { flying: false });
  }, [ready, selectedId, sites]);

  return (
    <div className="relative h-full w-full bg-city-surface2">
      <div ref={containerRef} className="h-full w-full" />
      {failed && (
        <div
          role="alert"
          className="absolute inset-0 flex items-center justify-center p-6 text-center text-[14px] text-city-muted"
        >
          Не удалось загрузить карту. Список площадок доступен на экране «Площадки».
        </div>
      )}
    </div>
  );
}
