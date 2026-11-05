'use client';

import { useEffect } from 'react';
import { useI18n } from '../../lib/i18n/useI18n';

/** Shows the language it switches to, written in that language. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const next = lang === 'kk' ? 'ru' : 'kk';

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return (
    <button
      type="button"
      lang={next}
      aria-label={t('lang.switch')}
      onClick={() => setLang(next)}
      className="flex min-h-11 shrink-0 items-center rounded-lg border border-city-border bg-white px-2.5 text-[13px] font-semibold text-city-text hover:border-city-border-hover"
    >
      {next === 'kk' ? 'ҚАЗ' : 'РУС'}
    </button>
  );
}
