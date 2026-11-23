'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { importTicketsFromHash, readTickets, ticketsLink } from '../../lib/client/myTickets';
import { StagePill, formatDate } from './ticketLabels';

const panel = 'rounded-[16px] border border-city-border bg-white p-5 sm:p-6';
const button =
  'inline-flex min-h-11 items-center justify-center rounded-[10px] border border-city-border bg-white px-5 text-[14px] font-medium text-city-text hover:border-gov-600';

/** The ticket's status, or {failed: 'missing' | 'error'} so the row never waits forever. */
async function fetchStatus({ code, secret }) {
  try {
    const res = await fetch(
      `/api/public/tickets/${encodeURIComponent(code)}?s=${encodeURIComponent(secret)}`,
      { cache: 'no-store' },
    );
    if (res.status === 404) return { failed: 'missing' };
    if (!res.ok) return { failed: 'error' };
    return await res.json();
  } catch {
    return { failed: 'error' };
  }
}

export function MyTickets() {
  const router = useRouter();
  const [tickets, setTickets] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (importTicketsFromHash(window.location.hash) > 0 || window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    const list = readTickets().reverse();
    setTickets(list);
    let alive = true;
    for (const ticket of list) {
      fetchStatus(ticket).then((data) => {
        if (alive && data) setStatuses((prev) => ({ ...prev, [ticket.code]: data }));
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  function search(event) {
    event.preventDefault();
    const value = query.trim();
    if (value) router.push(`/status/${encodeURIComponent(value)}`);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(ticketsLink(window.location.origin));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt('Скопируйте ссылку', ticketsLink(window.location.origin));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-[28px] font-semibold text-city-text">Мои обращения</h1>

      <form onSubmit={search} className={panel}>
        <label htmlFor="find-ticket" className="text-[15px] font-semibold text-city-text">
          Найти обращение
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id="find-ticket"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Номер, например АБ-0001"
            autoComplete="off"
            className="min-h-11 flex-1 rounded-[10px] border border-city-border bg-white px-3 text-[15px] text-city-text"
          />
          <button type="submit" className="glass-button-primary !min-h-11 !rounded-[10px] !px-6">
            Найти
          </button>
        </div>
      </form>

      {tickets === null ? null : tickets.length === 0 ? (
        <div className={panel}>
          <p className="text-[15px] text-city-text">На этом устройстве обращений пока нет.</p>
          <p className="mt-1 text-[14px] text-city-muted">
            После отправки обращения его номер появится здесь.
          </p>
          <Link href="/report" className={`${button} mt-4`}>
            Отправить обращение
          </Link>
        </div>
      ) : (
        <>
          <ul className="space-y-3">
            {tickets.map((ticket) => {
              const status = statuses[ticket.code];
              return (
                <li key={ticket.code}>
                  <Link
                    href={`/status/${encodeURIComponent(ticket.code)}?s=${ticket.secret}`}
                    className="flex items-center justify-between gap-3 rounded-[16px] border border-city-border bg-white px-5 py-4 hover:border-gov-600"
                  >
                    <div>
                      <div className="text-[17px] font-semibold text-city-text">{ticket.code}</div>
                      {status && !status.failed ? (
                        <div className="text-[13px] text-city-subtle">
                          {formatDate(status.updated_at ?? status.steps?.at(-1)?.at)}
                        </div>
                      ) : null}
                    </div>
                    {status?.failed ? (
                      <span className="text-[13px] text-city-muted">
                        {status.failed === 'missing' ? 'Не найдено' : 'Не удалось загрузить'}
                      </span>
                    ) : status ? (
                      <StagePill stage={status.stage} />
                    ) : (
                      <span className="text-[13px] text-city-subtle">…</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className={panel}>
            <h2 className="text-[15px] font-semibold text-city-text">
              Перенести на другое устройство
            </h2>
            <p className="mt-1 text-[14px] text-city-muted">
              Откройте ссылку на другом устройстве, и обращения появятся там. Никому её не
              передавайте.
            </p>
            <button type="button" onClick={copyLink} className={`${button} mt-3`}>
              {copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
