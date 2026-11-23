'use client';

import { useEffect, useRef, useState } from 'react';
import { createMap } from '../../lib/client/mapEngine';
import { useI18n } from '../../lib/i18n/useI18n';
import { describeSiteStatus } from '../../lib/waste/rules';

const SELECTED_ZOOM = 15;

export default function SiteMap({ center, zoom, sites, settings, selectedId, onSelect }) {
  const { t, localized } = useI18n();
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

    createMap(containerRef.current, initialViewRef.current)
      .then((map) => {
        if (cancelled) {
          map.destroy();
          return;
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

    const dots = sites.map((site) => {
      const status = describeSiteStatus(site, settings);
      return map.dot({
        lat: site.lat,
        lng: site.lng,
        color: status.color,
        selected: site.id === selectedId,
        hint: `${site.address}: ${localized(status)}${status.stale ? ` (${t('waste.staleShort')})` : ''}`,
        onClick: () => onSelectRef.current?.(site.id),
      });
    });

    return () => dots.forEach((dot) => dot.remove());
  }, [ready, sites, settings, selectedId, t, localized]);

  // Keep the chosen site in view when it's picked from a list or by location.
  useEffect(() => {
    const site = sites.find((item) => item.id === selectedId);
    if (ready && site) mapRef.current?.panTo({ lat: site.lat, lng: site.lng }, SELECTED_ZOOM);
  }, [ready, selectedId, sites]);

  return (
    <div className="relative h-full w-full bg-city-surface2">
      <div ref={containerRef} className="h-full w-full" />
      {failed && (
        <div
          role="alert"
          className="absolute inset-0 flex items-center justify-center p-6 text-center text-[14px] text-city-muted"
        >
          {t('waste.mapFailed')}
        </div>
      )}
    </div>
  );
}
