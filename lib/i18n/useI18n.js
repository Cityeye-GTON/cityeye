'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { localized as pick, translate } from './messages';

const STORAGE_KEY = 'cityeye_lang';
const listeners = new Set();

function readLanguage() {
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'ru' || saved === 'kk') return saved;
  return window.navigator.language?.toLowerCase().startsWith('kk') ? 'kk' : 'ru';
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The chosen language, shared by every screen and kept between visits. */
export function useI18n() {
  const lang = useSyncExternalStore(subscribe, readLanguage, () => 'ru');

  const setLang = useCallback((next) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    listeners.forEach((listener) => listener());
  }, []);

  return useMemo(
    () => ({
      lang,
      setLang,
      t: (key, params) => translate(lang, key, params),
      localized: (item, field) => pick(lang, item, field),
      // Server messages are in Russian, so other languages get the general text.
      errorText: (error, fallbackKey) =>
        lang === 'ru' && error?.message ? error.message : translate(lang, fallbackKey),
    }),
    [lang, setLang],
  );
}
