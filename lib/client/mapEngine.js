'use client';

import { waitForYmaps } from './yandexMapLoader';

/**
 * One small map interface for every map in the app, with two engines behind
 * it: 2GIS (when a key is set) and Yandex (until then). Screens draw dots,
 * icons and circles and listen for clicks; they don't know which engine runs.
 *
 * Coordinates are always { lat, lng } here; 2GIS itself wants [lng, lat].
 */

const TWO_GIS_KEY = process.env.NEXT_PUBLIC_2GIS_KEY || '';
const MAPGL_SCRIPT = 'https://mapgl.2gis.com/api/js/v1';
const LOAD_TIMEOUT_MS = 15000;

export const MAP_ENGINE = TWO_GIS_KEY ? '2gis' : 'yandex';

let mapglPromise = null;

function loadMapgl() {
  if (window.mapgl) return Promise.resolve(window.mapgl);
  if (mapglPromise) return mapglPromise;
  mapglPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = MAPGL_SCRIPT;
    script.async = true;
    const timer = window.setTimeout(
      () => reject(new Error('2GIS map did not load')),
      LOAD_TIMEOUT_MS,
    );
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.mapgl) resolve(window.mapgl);
      else reject(new Error('2GIS map did not load'));
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('2GIS map did not load'));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    mapglPromise = null;
    throw error;
  });
  return mapglPromise;
}

function svgUrl(svg) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function coordsText(lat, lng) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function twoGisEngine(mapgl, map) {
  const remover = (object) => ({ remove: () => object.destroy() });
  return {
    kind: '2gis',
    /** A round dot with a white ring, as on the old maps. */
    dot({ lat, lng, color, selected = false, onClick }) {
      const dot = new mapgl.CircleMarker(map, {
        coordinates: [lng, lat],
        radius: selected ? 18 : 14,
        color,
        strokeWidth: selected ? 4 : 3,
        strokeColor: '#ffffff',
        zIndex: selected ? 10 : 5,
      });
      if (onClick) dot.on('click', onClick);
      return remover(dot);
    },
    /** An SVG picture; `anchor` is the point of the picture that sits on the place. */
    icon({ lat, lng, svg, size, anchor, onClick, zIndex }) {
      const marker = new mapgl.Marker(map, {
        coordinates: [lng, lat],
        icon: svgUrl(svg),
        size,
        anchor,
        zIndex,
      });
      if (onClick) marker.on('click', onClick);
      return remover(marker);
    },
    /** A circle on the ground, in metres. Colours may carry alpha: #rrggbbaa. */
    circle({ lat, lng, radius, fill, stroke }) {
      return remover(
        new mapgl.Circle(map, {
          coordinates: [lng, lat],
          radius,
          color: fill,
          strokeColor: stroke,
          strokeWidth: 1,
          interactive: false,
        }),
      );
    },
    onClick(handler) {
      const listener = (event) => handler({ lat: event.lngLat[1], lng: event.lngLat[0] });
      map.on('click', listener);
      return () => map.off('click', listener);
    },
    panTo({ lat, lng }, zoom) {
      map.setCenter([lng, lat]);
      if (zoom) map.setZoom(Math.max(map.getZoom(), zoom));
    },
    disableDrag() {},
    destroy() {
      map.destroy();
    },
    async address({ lat, lng }) {
      try {
        const url = new URL('https://catalog.api.2gis.com/3.0/items/geocode');
        url.searchParams.set('lat', lat);
        url.searchParams.set('lon', lng);
        url.searchParams.set('fields', 'items.address');
        url.searchParams.set('locale', 'ru_KZ');
        url.searchParams.set('key', TWO_GIS_KEY);
        const response = await fetch(url);
        const data = await response.json();
        const item = data?.result?.items?.[0];
        return item?.full_name || item?.address_name || item?.name || coordsText(lat, lng);
      } catch {
        return coordsText(lat, lng);
      }
    },
  };
}

function yandexEngine(ymaps, map) {
  const add = (object) => {
    map.geoObjects.add(object);
    return { remove: () => map.geoObjects.remove(object) };
  };
  return {
    kind: 'yandex',
    dot({ lat, lng, color, selected = false, hint, onClick }) {
      const placemark = new ymaps.Placemark(
        [lat, lng],
        { hintContent: hint },
        { preset: selected ? 'islands#dotIcon' : 'islands#circleIcon', iconColor: color },
      );
      if (onClick) placemark.events.add('click', onClick);
      return add(placemark);
    },
    icon({ lat, lng, svg, size, anchor, hint, onClick, zIndex }) {
      const placemark = new ymaps.Placemark(
        [lat, lng],
        { hintContent: hint },
        {
          iconLayout: 'default#image',
          iconImageHref: svgUrl(svg),
          iconImageSize: size,
          iconImageOffset: [-anchor[0], -anchor[1]],
          zIndex,
        },
      );
      if (onClick) placemark.events.add('click', onClick);
      return add(placemark);
    },
    circle({ lat, lng, radius, fill, stroke, hint }) {
      return add(
        new ymaps.Circle(
          [[lat, lng], radius],
          { hintContent: hint },
          { fillColor: fill, strokeColor: stroke, strokeOpacity: 0.5, strokeWidth: 1 },
        ),
      );
    },
    onClick(handler) {
      const listener = (event) => {
        const [lat, lng] = event.get('coords');
        handler({ lat, lng });
      };
      map.events.add('click', listener);
      return () => map.events.remove('click', listener);
    },
    panTo({ lat, lng }, zoom) {
      map.setCenter([lat, lng], zoom ? Math.max(map.getZoom(), zoom) : map.getZoom(), {
        duration: 250,
      });
    },
    disableDrag() {
      map.behaviors.disable('drag');
    },
    destroy() {
      map.destroy();
    },
    async address({ lat, lng }) {
      try {
        const result = await ymaps.geocode([lat, lng]);
        return result.geoObjects.get(0)?.getAddressLine?.() ?? coordsText(lat, lng);
      } catch {
        return coordsText(lat, lng);
      }
    },
  };
}

/**
 * Make a map in `container`. `center` is [lat, lng]. Zoom buttons are shown on
 * a computer only: on a phone two fingers zoom, and buttons cover the map.
 */
export async function createMap(container, { center, zoom, controls = true }) {
  const zoomButtons = controls && window.innerWidth >= 640;
  if (MAP_ENGINE === '2gis') {
    const mapgl = await loadMapgl();
    const map = new mapgl.Map(container, {
      center: [center[1], center[0]],
      zoom,
      key: TWO_GIS_KEY,
      lang: 'ru',
      enableTrackResize: true,
      zoomControl: zoomButtons ? 'topRight' : false,
    });
    return twoGisEngine(mapgl, map);
  }
  const ymaps = await waitForYmaps();
  const map = new ymaps.Map(
    container,
    { center, zoom, controls: zoomButtons ? ['zoomControl'] : [] },
    { suppressMapOpenBlock: true, yandexMapAutoSwitch: false, autoFitToViewport: 'always' },
  );
  return yandexEngine(ymaps, map);
}
