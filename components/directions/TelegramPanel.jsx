'use client';

import { useEffect, useState } from 'react';
import { createTelegramInvite, getTelegramConnections } from '../../lib/client/api';

const INVITES = {
  carrier: {
    label: 'Подключить перевозчика',
    countKey: 'carriers',
    countLabel: 'Перевозчиков подключено',
    what: 'Перевозчик получает новые задания.',
  },
  escalation: {
    label: 'Подключить ответственного',
    countKey: 'escalation',
    countLabel: 'Ответственный за эскалации',
    what: 'Ответственный в акимате получает сообщения о просроченных сроках.',
  },
};

/** One-time links that connect people to the bot, so nobody has to type a chat id. */
export function TelegramPanel({ direction, purposes, roleId }) {
  const [connections, setConnections] = useState(null);
  const [invite, setInvite] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const invites = purposes.map((purpose) => ({ purpose, ...INVITES[purpose] }));

  useEffect(() => {
    let cancelled = false;
    getTelegramConnections(direction.slug, roleId)
      .then((result) => {
        if (!cancelled) setConnections(result);
      })
      .catch(() => {
        if (!cancelled) setConnections({ configured: false });
      });
    return () => {
      cancelled = true;
    };
  }, [direction.slug, roleId]);

  async function createInvite(item) {
    setBusy(true);
    setError(null);
    try {
      const { link } = await createTelegramInvite(direction.slug, item.purpose, roleId);
      setInvite({ link, label: item.label });
    } catch (inviteError) {
      setError(inviteError.message || 'Не удалось создать приглашение');
    } finally {
      setBusy(false);
    }
  }

  if (!connections?.configured) return null;

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">Сообщения в Telegram</h2>
      <p className="mt-1 text-[13px] text-city-muted">
        {invites.map((item) => item.what).join(' ')} Ссылка работает один раз и 7 дней.
      </p>
      <ul className="mt-2 text-[13px] text-city-text">
        {invites.map((item) => (
          <li key={item.purpose}>
            {item.countLabel}: {connections[item.countKey]}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {invites.map((item) => (
          <button
            key={item.purpose}
            type="button"
            disabled={busy}
            onClick={() => createInvite(item)}
            className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
      </div>
      {invite && (
        <p role="status" className="mt-3 text-[13px] text-city-text">
          {invite.label}: отправьте эту ссылку человеку.{' '}
          <a
            href={invite.link}
            target="_blank"
            rel="noreferrer"
            className="break-all text-gov-700 underline underline-offset-2"
          >
            {invite.link}
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
