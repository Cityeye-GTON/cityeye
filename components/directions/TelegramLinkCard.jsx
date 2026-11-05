'use client';

import { useState } from 'react';
import { Send } from 'lucide-react';
import { createTelegramLink, getMyTelegram } from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { useI18n } from '../../lib/i18n/useI18n';
import { useCityEye } from '../app/CityEyeProvider';

const RECHECK_MS = 5_000;

/** Asks a signed-in person to connect Telegram. Gone once they have. */
export function TelegramLinkCard() {
  const { user } = useCityEye();
  if (!user || user.demo) return null;
  return <LinkCard />;
}

function LinkCard() {
  const { t, errorText } = useI18n();
  // Rechecks when they come back from Telegram, so the card disappears on its own.
  const { data } = useCachedQuery('me-telegram', getMyTelegram, { staleMs: RECHECK_MS });
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!data?.configured || data.linked) return null;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      setLink((await createTelegramLink()).link);
    } catch (createError) {
      setError(errorText(createError, 'tgLink.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-gov-200 bg-gov-50 p-4">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold text-city-text">
        <Send size={16} aria-hidden="true" />
        {t('tgLink.title')}
      </h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('tgLink.text')}</p>
      {link ? (
        <a
          href={link}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700"
        >
          {t('tgLink.open')}
        </a>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={create}
          className="mt-3 min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {t('tgLink.connect')}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
