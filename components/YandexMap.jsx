import { useEffect, useRef, useState } from 'react';
import { createMap, fitYandexMap, MAP_ENGINE } from '../lib/client/mapEngine';
import { loadYmapsModule, waitForYmaps } from '../lib/client/yandexMapLoader';
import {
  buildHeatmapLayerConfig,
  dotColor,
  dotSvg,
  getHotspotStyle,
  getPinVisualMeta,
  hotspotBadgeSvg,
  pinOffset,
  pinSize,
  pinSvg,
} from '../lib/client/yandexMapVisuals';

const DEFAULT_CENTER = [43.238949, 76.889709];
const DEFAULT_ZOOM = 13;
const PHONE_WIDTH_PX = 640;

/** Phones zoom with two fingers; on-screen buttons would sit under the header. */
function mapControls() {
  return window.innerWidth < PHONE_WIDTH_PX ? [] : ['zoomControl'];
}

function hasValidCoords(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function getCoords(pin) {
  if (Array.isArray(pin?.coords) && pin.coords.length === 2) {
    const [lat, lng] = pin.coords.map(Number);
    return hasValidCoords(lat, lng) ? [lat, lng] : null;
  }

  const lat = Number(pin?.lat);
  const lng = Number(pin?.lng);
  return hasValidCoords(lat, lng) ? [lat, lng] : null;
}

function createPinPlacemark(ymaps, pin, selectedReportId, markerStyle = 'pin') {
  const coords = getCoords(pin);
  if (!coords) return null;

  if (markerStyle === 'dot') {
    const count = Number(pin.appeal_count) > 1 ? String(pin.appeal_count) : '';
    const dot = dotSvg(dotColor(pin), count, String(pin.id) === String(selectedReportId));
    return new ymaps.Placemark(
      coords,
      { hintContent: pin.detected_issue_title ?? pin.title ?? 'Проблема' },
      {
        iconLayout: 'default#image',
        iconImageHref: `data:image/svg+xml,${encodeURIComponent(dot.svg)}`,
        iconImageSize: dot.size,
        iconImageOffset: [-dot.anchor[0], -dot.anchor[1]],
      },
    );
  }

  const { severity, type, typeColor, isSelected, severityKey } = getPinVisualMeta(
    pin,
    selectedReportId,
  );
  const svg = pinSvg(typeColor, severity.color, severity.pulse, {
    type,
    selected: isSelected,
    resolved: severityKey === 'resolved',
    motionKey: pin.id ?? `${coords[0]}-${coords[1]}`,
  });

  return new ymaps.Placemark(
    coords,
    {
      hintContent: pin.detected_issue_title ?? pin.label ?? pin.type ?? 'Проблема',
    },
    {
      iconLayout: 'default#image',
      iconImageHref: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      iconImageSize: pinSize(isSelected),
      iconImageOffset: pinOffset(isSelected),
      hideIconOnBalloonOpen: false,
    },
  );
}

/** The margin for fitPoints: the page's function, or the default. */
function fitMarginOf(fitPoints) {
  return typeof fitPoints === 'function' ? fitPoints() : undefined;
}

/** How many dots and heat points are on the map now, readable from the page (data-dots, data-heat). */
function markDrawn(element, name, count) {
  if (element) element.dataset[name] = String(count);
}

function clearPinLayer(map, pinsRef) {
  pinsRef.current.forEach((entry) => map.geoObjects.remove(entry.placemark));
  pinsRef.current = [];
}

function clearGeoObjects(map, objectsRef) {
  objectsRef.current.forEach((object) => map.geoObjects.remove(object));
  objectsRef.current = [];
}

function destroyHeatmap(heatmapRef) {
  if (heatmapRef.current?.destroy) {
    heatmapRef.current.destroy();
  }
  heatmapRef.current = null;
}

async function resolveAddress(ymaps, coords) {
  try {
    const result = await ymaps.geocode(coords);
    return (
      result.geoObjects.get(0)?.getAddressLine?.() ??
      `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}`
    );
  } catch {
    return `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}`;
  }
}

/** While the map loads, a plain grey field; if it fails, one line saying so. */
function MapRuntimeOverlay({ mapState }) {
  if (mapState === 'ready') return null;
  return (
    <div
      role={mapState === 'error' ? 'alert' : undefined}
      aria-busy={mapState !== 'error'}
      className="absolute inset-0 z-[5] flex items-center justify-center bg-city-surface2 p-6 text-center text-[14px] text-city-muted"
    >
      {mapState === 'error' ? 'Карта не загрузилась. Обновите страницу.' : 'Загружаем карту…'}
    </div>
  );
}

function HeatmapFallbackNotice({ heatmapNotice, interactive, mapState }) {
  if (!heatmapNotice || mapState !== 'ready') return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: interactive ? 56 : 14,
        right: 14,
        zIndex: 22,
        maxWidth: 320,
        borderRadius: 14,
        border: '1px solid rgba(253,230,138,0.95)',
        background: 'rgba(255,251,235,0.94)',
        padding: '10px 12px',
        boxShadow: '0 12px 28px rgba(15,23,42,0.08)',
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: '0.08em',
          color: '#a16207',
        }}
      >
        Fallback
      </div>
      <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.5, color: '#854d0e' }}>
        {heatmapNotice}
      </div>
    </div>
  );
}

function InteractiveLocationHint({ interactive, selectedAddress }) {
  if (!interactive || selectedAddress) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: 12,
        left: '50%',
        transform: 'translateX(-50%)',
        background: 'rgba(255,255,255,0.85)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        border: '1px solid rgba(226,232,224,0.9)',
        color: '#64748b',
        borderRadius: 999,
        padding: '6px 16px',
        fontSize: 12,
        fontWeight: 500,
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
      }}
    >
      Кликните на карту, чтобы отметить место
    </div>
  );
}

function SelectedAddressOverlay({ interactive, selectedAddress }) {
  if (!interactive || !selectedAddress) return null;

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 14,
        left: 14,
        right: 14,
        background: 'rgba(255,255,255,0.9)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        border: '1px solid rgba(226,232,224,0.9)',
        borderRadius: 12,
        padding: '10px 14px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          flexShrink: 0,
          background: 'rgba(37,99,235,0.08)',
          border: '1px solid rgba(37,99,235,0.2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#2563eb"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" />
          <circle cx="12" cy="10" r="3" />
        </svg>
      </div>
      <span style={{ fontSize: 12, color: '#0f172a', fontWeight: 500, lineHeight: 1.4 }}>
        {selectedAddress}
      </span>
    </div>
  );
}

function YandexMapClassic({
  markerStyle = 'pin',
  reports = [],
  heatmapPoints = [],
  hotspots = [],
  heatmapMode = 'pins',
  interactive = false,
  // A small picture of the map (the residents' home): no zoom buttons.
  preview = false,
  onLocationSelect,
  selectedReportId = null,
  onReportSelect,
  center = DEFAULT_CENTER,
  zoom = DEFAULT_ZOOM,
  // The whole region: once the dots arrive, show them all (`zoom` for one).
  // true, or a function giving the margin [top, right, bottom, left] that
  // the page's own panels cover.
  fitPoints = false,
}) {
  // Starting position only. To move to another place, remount with a new key.
  const initialViewRef = useRef({ center, zoom });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const fittedRef = useRef(false);
  const userPlacemarkRef = useRef(null);
  const pinsRef = useRef([]);
  const clustererRef = useRef(null);
  const heatmapRef = useRef(null);
  const hotspotObjectsRef = useRef([]);
  const [selectedAddress, setSelectedAddress] = useState('');
  const [mapState, setMapState] = useState('loading');
  const [mapError, setMapError] = useState('');
  const [heatmapStatus, setHeatmapStatus] = useState('idle');
  const [heatmapNotice, setHeatmapNotice] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined' || !containerRef.current) return undefined;

    let cancelled = false;
    let mapClickHandler = null;

    const initMap = async () => {
      try {
        setMapState('loading');
        setMapError('');
        setSelectedAddress('');

        const ymaps = await waitForYmaps({ heatmap: true });
        if (cancelled || mapRef.current) return;

        const map = new ymaps.Map(
          containerRef.current,
          { ...initialViewRef.current, controls: preview ? [] : mapControls() },
          { suppressMapOpenBlock: true, yandexMapAutoSwitch: false, autoFitToViewport: 'always' },
        );

        mapRef.current = map;
        // On the residents' map the list sits on the left: zoom moves to the right.
        if (markerStyle === 'dot' && !preview) {
          map.controls.get('zoomControl')?.options.set('position', { right: 16, bottom: 200 });
        }
        setMapState('ready');

        if (!interactive) return;

        const updateSelection = async (coords) => {
          const address = await resolveAddress(ymaps, coords);
          if (cancelled) return;
          setSelectedAddress(address);
          onLocationSelect?.({ lat: coords[0], lng: coords[1], address });
        };

        mapClickHandler = async (event) => {
          const coords = event.get('coords');

          if (userPlacemarkRef.current) {
            map.geoObjects.remove(userPlacemarkRef.current);
          }

          const svg = pinSvg('#64748b', '#0f172a', false, {
            type: 'other',
            selected: true,
            motionKey: 'interactive-pin',
          });

          const userPin = new ymaps.Placemark(
            coords,
            { hintContent: 'Место проблемы' },
            {
              iconLayout: 'default#image',
              iconImageHref: `data:image/svg+xml,${encodeURIComponent(svg)}`,
              iconImageSize: [44, 56],
              iconImageOffset: [-22, -50],
              draggable: true,
            },
          );

          map.geoObjects.add(userPin);
          userPlacemarkRef.current = userPin;

          userPin.events.add('dragend', async () => {
            await updateSelection(userPin.geometry.getCoordinates());
          });

          await updateSelection(coords);
        };

        map.events.add('click', mapClickHandler);
      } catch (error) {
        if (cancelled) return;
        setMapState('error');
        setMapError(
          error?.message ||
            'Не удалось инициализировать Яндекс Карты. Обновите страницу и проверьте загрузку Yandex Maps script.',
        );
      }
    };

    initMap();

    return () => {
      cancelled = true;

      if (mapRef.current && mapClickHandler) {
        mapRef.current.events.remove('click', mapClickHandler);
      }

      destroyHeatmap(heatmapRef);
      if (mapRef.current) {
        mapRef.current.destroy();
        mapRef.current = null;
      }

      pinsRef.current = [];
      hotspotObjectsRef.current = [];
      userPlacemarkRef.current = null;
    };
  }, [interactive, markerStyle, onLocationSelect, preview]);

  useEffect(() => {
    if (!mapRef.current || typeof window === 'undefined' || mapState !== 'ready') return;

    clearPinLayer(mapRef.current, pinsRef);
    if (clustererRef.current) {
      mapRef.current.geoObjects.remove(clustererRef.current);
      clustererRef.current = null;
    }

    const shouldHidePins = heatmapMode === 'heatmap' && heatmapStatus === 'ready';
    markDrawn(containerRef.current, 'dots', 0);
    if (shouldHidePins) return;

    const ymaps = window.ymaps;

    reports.forEach((pin) => {
      const placemark = createPinPlacemark(ymaps, pin, selectedReportId, markerStyle);
      if (!placemark) return;

      if (onReportSelect) {
        placemark.events.add('click', () => {
          onReportSelect(pin);
        });
      }

      if (markerStyle !== 'dot') mapRef.current.geoObjects.add(placemark);
      pinsRef.current.push({ id: pin.id, placemark, report: pin });
    });
    markDrawn(containerRef.current, 'dots', pinsRef.current.length);

    // Close dots gather into a circle with their number and open up on zoom.
    if (markerStyle === 'dot' && pinsRef.current.length > 0) {
      const clusterer = new ymaps.Clusterer({
        preset: 'islands#invertedDarkBlueClusterIcons',
        gridSize: 64,
        groupByCoordinates: false,
        hasBalloon: false,
        zoomMargin: 40,
      });
      clusterer.add(pinsRef.current.map((entry) => entry.placemark));
      mapRef.current.geoObjects.add(clusterer);
      clustererRef.current = clusterer;
      pinsRef.current = [];
    }
  }, [
    heatmapMode,
    heatmapStatus,
    markerStyle,
    mapState,
    onReportSelect,
    reports,
    selectedReportId,
  ]);

  useEffect(() => {
    if (!mapRef.current || typeof window === 'undefined' || mapState !== 'ready') return undefined;

    markDrawn(containerRef.current, 'heat', 0);
    if (heatmapMode === 'pins' || heatmapPoints.length === 0) {
      heatmapRef.current?.setMap?.(null);
      setHeatmapStatus('idle');
      setHeatmapNotice('');
      return undefined;
    }

    const ymaps = window.ymaps;
    const config = buildHeatmapLayerConfig(heatmapPoints);
    if (!config) {
      heatmapRef.current?.setMap?.(null);
      setHeatmapStatus('idle');
      setHeatmapNotice('');
      return undefined;
    }

    let cancelled = false;
    setHeatmapStatus('loading');

    loadYmapsModule(ymaps, 'Heatmap')
      .then((Heatmap) => {
        if (cancelled || !mapRef.current) return;

        try {
          destroyHeatmap(heatmapRef);
          heatmapRef.current = new Heatmap(config.featureCollection, config.options);
          heatmapRef.current.setMap(mapRef.current);
          markDrawn(containerRef.current, 'heat', heatmapPoints.length);
          setHeatmapStatus('ready');
          setHeatmapNotice('');
        } catch {
          heatmapRef.current?.setMap?.(null);
          setHeatmapStatus('error');
          setHeatmapNotice('Тепловая карта недоступна. Показываем метки.');
        }
      })
      .catch(() => {
        if (cancelled) return;
        heatmapRef.current?.setMap?.(null);
        setHeatmapStatus('error');
        setHeatmapNotice('Тепловая карта не загрузилась. Показываем метки.');
      });

    return () => {
      cancelled = true;
    };
  }, [heatmapMode, heatmapPoints, mapState]);

  useEffect(() => {
    if (!mapRef.current || typeof window === 'undefined' || mapState !== 'ready') return;

    clearGeoObjects(mapRef.current, hotspotObjectsRef);

    if (heatmapMode === 'pins' || hotspots.length === 0) return;

    const ymaps = window.ymaps;
    const nextObjects = [];

    hotspots.forEach((hotspot) => {
      const style = getHotspotStyle(hotspot.route_hint);
      const radius = Number(hotspot.radius_m) || 180;
      const center = [hotspot.center_lat, hotspot.center_lng];

      const zone = new ymaps.Circle(
        [center, radius],
        {
          hintContent: `${hotspot.label}: ${hotspot.summary}`,
        },
        {
          fillColor: style.fill,
          strokeColor: style.stroke,
          strokeOpacity: 0.7,
          strokeWidth: 2,
          interactivityModel: 'default#transparent',
          zIndex: 1200,
        },
      );

      const badge = new ymaps.Placemark(
        center,
        {
          hintContent: `${hotspot.label}: ${hotspot.summary}`,
          balloonContentHeader: hotspot.label,
          balloonContentBody: `${hotspot.summary}<br/>${hotspot.pressure_label}`,
        },
        {
          iconLayout: 'default#image',
          iconImageHref: `data:image/svg+xml,${encodeURIComponent(hotspotBadgeSvg(hotspot))}`,
          iconImageSize: [124, 54],
          iconImageOffset: [-26, -28],
          hideIconOnBalloonOpen: false,
          zIndex: 1500,
        },
      );

      mapRef.current.geoObjects.add(zone);
      mapRef.current.geoObjects.add(badge);
      nextObjects.push(zone, badge);
    });

    hotspotObjectsRef.current = nextObjects;
  }, [heatmapMode, hotspots, mapState]);

  // Once, before a selected dot is centred: a dot chosen by link wins.
  useEffect(() => {
    if (!fitPoints || fittedRef.current || !mapRef.current || mapState !== 'ready') return;
    const points = reports.map(getCoords).filter(Boolean);
    if (points.length === 0) return;
    fittedRef.current = true;
    if (selectedReportId == null) {
      fitYandexMap(mapRef.current, points, initialViewRef.current.zoom, fitMarginOf(fitPoints));
    }
  }, [fitPoints, mapState, reports, selectedReportId]);

  useEffect(() => {
    if (!mapRef.current || interactive) return;

    const selectedEntry =
      selectedReportId == null
        ? null
        : pinsRef.current.find((entry) => String(entry.id) === String(selectedReportId));

    const coords =
      selectedEntry?.placemark?.geometry?.getCoordinates?.() ??
      getCoords(reports.find((report) => String(report.id) === String(selectedReportId)));

    if (coords) {
      mapRef.current.setCenter(coords, Math.max(mapRef.current.getZoom(), 14), { duration: 250 });
    }
  }, [interactive, reports, selectedReportId]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <MapRuntimeOverlay mapState={mapState} mapError={mapError} />
      <HeatmapFallbackNotice
        heatmapNotice={heatmapNotice}
        interactive={interactive}
        mapState={mapState}
      />
      <InteractiveLocationHint interactive={interactive} selectedAddress={selectedAddress} />
      <SelectedAddressOverlay interactive={interactive} selectedAddress={selectedAddress} />
    </div>
  );
}

const HEAT_COLOR = '#dc2626';

/**
 * The same map on 2GIS. 2GIS has no heat layer of its own here, so heat is
 * drawn as soft circles that grow with the weight of each point.
 */
function TwoGisMap({
  markerStyle = 'pin',
  reports = [],
  heatmapPoints = [],
  hotspots = [],
  heatmapMode = 'pins',
  interactive = false,
  // A small picture of the map (the residents' home): no zoom buttons.
  preview = false,
  onLocationSelect,
  selectedReportId = null,
  onReportSelect,
  center = DEFAULT_CENTER,
  zoom = DEFAULT_ZOOM,
  // The whole region: once the dots arrive, show them all (`zoom` for one).
  // true, or a function giving the margin [top, right, bottom, left] that
  // the page's own panels cover.
  fitPoints = false,
}) {
  const initialViewRef = useRef({ center, zoom });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const fittedRef = useRef(false);
  const handlersRef = useRef({ onLocationSelect, onReportSelect });
  const [selectedAddress, setSelectedAddress] = useState('');
  const [mapState, setMapState] = useState('loading');
  const [mapError, setMapError] = useState('');

  useEffect(() => {
    handlersRef.current = { onLocationSelect, onReportSelect };
  }, [onLocationSelect, onReportSelect]);

  useEffect(() => {
    let cancelled = false;
    let userPin = null;
    let stopClicks = null;

    createMap(containerRef.current, { ...initialViewRef.current, controls: !preview })
      .then((map) => {
        if (cancelled) {
          map.destroy();
          return;
        }
        mapRef.current = map;
        setMapState('ready');
        if (!interactive) return;

        stopClicks = map.onClick(async (point) => {
          userPin?.remove();
          userPin = map.icon({
            ...point,
            svg: pinSvg('#64748b', '#0f172a', false, {
              type: 'other',
              selected: true,
              motionKey: 'interactive-pin',
            }),
            size: [44, 56],
            anchor: [22, 50],
            zIndex: 20,
          });
          const address = await map.address(point);
          if (cancelled) return;
          setSelectedAddress(address);
          handlersRef.current.onLocationSelect?.({ ...point, address });
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setMapState('error');
        setMapError(error?.message || 'Карта не загрузилась. Обновите страницу.');
      });

    return () => {
      cancelled = true;
      stopClicks?.();
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, [interactive, preview]);

  const showPins = heatmapMode !== 'heatmap' || heatmapPoints.length === 0;
  const showHeat = heatmapMode !== 'pins';

  useEffect(() => {
    const map = mapRef.current;
    markDrawn(containerRef.current, 'dots', 0);
    if (!map || mapState !== 'ready' || !showPins) return undefined;
    const objects = [];
    for (const pin of reports) {
      const coords = getCoords(pin);
      if (!coords) continue;
      const { severity, type, typeColor, isSelected, severityKey } = getPinVisualMeta(
        pin,
        selectedReportId,
      );
      const offset = pinOffset(isSelected);
      if (markerStyle === 'dot') {
        const count = Number(pin.appeal_count) > 1 ? String(pin.appeal_count) : '';
        const dot = dotSvg(dotColor(pin), count, isSelected);
        objects.push(
          map.icon({
            lat: coords[0],
            lng: coords[1],
            svg: dot.svg,
            size: dot.size,
            anchor: dot.anchor,
            zIndex: isSelected ? 15 : 10,
            onClick: () => handlersRef.current.onReportSelect?.(pin),
          }),
        );
        continue;
      }
      objects.push(
        map.icon({
          lat: coords[0],
          lng: coords[1],
          svg: pinSvg(typeColor, severity.color, severity.pulse, {
            type,
            selected: isSelected,
            resolved: severityKey === 'resolved',
            motionKey: pin.id ?? coords.join('-'),
          }),
          size: pinSize(isSelected),
          anchor: [-offset[0], -offset[1]],
          zIndex: isSelected ? 15 : 10,
          onClick: () => handlersRef.current.onReportSelect?.(pin),
        }),
      );
    }
    markDrawn(containerRef.current, 'dots', objects.length);
    return () => objects.forEach((object) => object.remove());
  }, [markerStyle, mapState, reports, selectedReportId, showPins]);

  useEffect(() => {
    const map = mapRef.current;
    markDrawn(containerRef.current, 'heat', 0);
    if (!map || mapState !== 'ready' || !showHeat) return undefined;
    const objects = [];
    for (const point of heatmapPoints) {
      const coords = getCoords(point);
      if (!coords) continue;
      const weight = Math.max(0.2, Math.min(1.8, Number(point.weight) || 0.2));
      objects.push(
        map.circle({
          lat: coords[0],
          lng: coords[1],
          radius: 120 + weight * 220,
          fill: `${HEAT_COLOR}2e`,
          stroke: `${HEAT_COLOR}00`,
        }),
      );
    }
    markDrawn(containerRef.current, 'heat', objects.length);
    for (const hotspot of hotspots) {
      const style = getHotspotStyle(hotspot.route_hint);
      const lat = Number(hotspot.center_lat);
      const lng = Number(hotspot.center_lng);
      if (!hasValidCoords(lat, lng)) continue;
      objects.push(
        map.circle({
          lat,
          lng,
          radius: Number(hotspot.radius_m) || 180,
          fill: style.fill,
          stroke: style.stroke,
        }),
        map.icon({
          lat,
          lng,
          svg: hotspotBadgeSvg(hotspot),
          size: [124, 54],
          anchor: [26, 28],
          zIndex: 12,
        }),
      );
    }
    return () => objects.forEach((object) => object.remove());
  }, [mapState, heatmapPoints, hotspots, showHeat]);

  // Once, before a selected dot is centred: a dot chosen by link wins.
  useEffect(() => {
    const map = mapRef.current;
    if (!fitPoints || fittedRef.current || !map || mapState !== 'ready') return;
    const points = reports.map(getCoords).filter(Boolean);
    if (points.length === 0) return;
    fittedRef.current = true;
    if (selectedReportId == null) {
      map.fitTo(points, initialViewRef.current.zoom, fitMarginOf(fitPoints));
    }
  }, [fitPoints, mapState, reports, selectedReportId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || interactive || mapState !== 'ready' || selectedReportId == null) return;
    const coords = getCoords(
      reports.find((report) => String(report.id) === String(selectedReportId)),
    );
    if (coords) map.panTo({ lat: coords[0], lng: coords[1] }, 14);
  }, [interactive, mapState, reports, selectedReportId]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <MapRuntimeOverlay mapState={mapState} mapError={mapError} />
      <InteractiveLocationHint interactive={interactive} selectedAddress={selectedAddress} />
      <SelectedAddressOverlay interactive={interactive} selectedAddress={selectedAddress} />
    </div>
  );
}

/** 2GIS when its key is set, Yandex until then. Same props either way. */
export default function YandexMap(props) {
  return MAP_ENGINE === '2gis' ? <TwoGisMap {...props} /> : <YandexMapClassic {...props} />;
}
