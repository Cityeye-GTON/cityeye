const MAPS_API_URL =
  'https://api-maps.yandex.ru/2.1/?apikey=2532047c-bcbe-42f2-9f54-e6a086239004&lang=ru_RU';
const HEATMAP_URL = 'https://yastatic.net/s3/mapsapi-jslibs/heatmap/0.0.1/heatmap.min.js';

const scripts = new Map();

function addScript(src) {
  if (!scripts.has(src)) {
    scripts.set(
      src,
      new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = resolve;
        script.onerror = () => {
          scripts.delete(src);
          reject(new Error(`${src} did not load.`));
        };
        document.head.appendChild(script);
      }),
    );
  }
  return scripts.get(src);
}

/** The maps script is heavy, so it loads only for a screen that has a map. */
export function waitForYmaps({ timeoutMs = 15000, pollIntervalMs = 100, heatmap = false } = {}) {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Yandex Maps can only load in the browser.'));
  }

  const apiLoaded = addScript(MAPS_API_URL);
  if (heatmap) {
    return apiLoaded
      .then(() => addScript(HEATMAP_URL).catch(() => {}))
      .then(() => waitForYmaps({ timeoutMs, pollIntervalMs }));
  }

  return new Promise((resolve, reject) => {
    // Don't wait out the timeout when the script has already failed.
    apiLoaded.catch(reject);

    let intervalId = null;
    let timeoutId = null;

    const cleanup = () => {
      if (intervalId) clearInterval(intervalId);
      if (timeoutId) clearTimeout(timeoutId);
      intervalId = null;
      timeoutId = null;
    };

    const resolveReady = () => {
      try {
        window.ymaps.ready(() => {
          cleanup();
          resolve(window.ymaps);
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    if (window.ymaps) {
      resolveReady();
      return;
    }

    intervalId = window.setInterval(() => {
      if (window.ymaps) {
        resolveReady();
      }
    }, pollIntervalMs);

    timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Yandex Maps script did not load in time.'));
    }, timeoutMs);
  });
}

export function loadYmapsModule(ymaps, moduleName) {
  if (!ymaps?.modules?.require) {
    return Promise.reject(new Error(`${moduleName} module is unavailable.`));
  }

  return new Promise((resolve, reject) => {
    ymaps.modules.require([moduleName], (loadedModule) => resolve(loadedModule), reject);
  });
}
