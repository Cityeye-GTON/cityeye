'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { readTickets, rememberTicket } from '../../lib/client/myTickets';
import { ticketDeepLink } from '../../lib/telegram/deepLink';
import { KIND_LABELS, StagePill, formatDate, stageLabel } from './ticketLabels';

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || null;
const DONE = new Set(['resolved', 'closed']);

const panel = 'rounded-[16px] border border-city-border bg-white p-5 sm:p-6';
const button =
  'inline-flex min-h-11 items-center justify-center rounded-[10px] border border-city-border bg-white px-5 text-[14px] font-medium text-city-text hover:border-gov-600';

function NotFound() {
  return (
    <div className={panel}>
      <h1 className="text-[22px] font-semibold text-city-text">Обращение не найдено</h1>
      <p className="mt-2 text-[14px] text-city-muted">
        Проверьте номер или откройте ссылку из «Мои обращения».
      </p>
      <Link href="/my" className={`${button} mt-4`}>
        Найти обращение
      </Link>
    </div>
  );
}

function Timeline({ steps }) {
  return (
    <ol className="mt-3 border-l-2 border-city-border pl-5">
      {steps.map((step, index) => (
        <li key={`${step.stage}-${step.at}-${index}`} className="relative pb-5 last:pb-0">
          <span
            aria-hidden="true"
            className={`absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2 border-white ${
              index === steps.length - 1 ? 'bg-gov-600' : 'bg-city-border-hover'
            }`}
          />
          <div className="text-[15px] font-medium text-city-text">{stageLabel(step.stage)}</div>
          <div className="text-[13px] text-city-subtle">{formatDate(step.at)}</div>
          {step.note ? <p className="mt-1 text-[14px] text-city-muted">{step.note}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function Confirm({ code, secret, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(solved) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/public/tickets/${encodeURIComponent(code)}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ s: secret, solved }),
      });
      if (res.status === 409) {
        // The database says why: «Ответ уже принят» or that it is not resolved yet.
        const body = await res.json().catch(() => null);
        setError(typeof body?.error === 'string' && body.error ? body.error : 'Ответ уже принят.');
      } else if (res.status === 429) {
        setError('Слишком много попыток. Повторите позже.');
      } else if (!res.ok) {
        setError('Не удалось отправить ответ. Повторите позже.');
      } else {
        const data = await res.json();
        onDone(data.stage);
        return;
      }
    } catch {
      setError('Не удалось отправить ответ. Повторите позже.');
    }
    setBusy(false);
  }

  return (
    <div>
      <h2 className="text-[17px] font-semibold text-city-text">Проблема решена?</h2>
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => send(true)}
          className="glass-button-primary !rounded-[10px] !px-8"
        >
          Да
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => send(false)}
          className={`${button} px-8`}
        >
          Нет
        </button>
      </div>
      {error ? <p className="mt-2 text-[13px] text-red-700">{error}</p> : null}
    </div>
  );
}

export function TicketStatus({ code }) {
  const [state, setState] = useState({ phase: 'loading' });
  const [secret, setSecret] = useState(null);
  const [answered, setAnswered] = useState(null);

  const load = useCallback(async () => {
    let s = new URLSearchParams(window.location.search).get('s');
    if (!s) s = readTickets().find((t) => t.code === code)?.secret ?? null;
    setSecret(s);
    try {
      const res = await fetch(
        `/api/public/tickets/${encodeURIComponent(code)}${s ? `?s=${encodeURIComponent(s)}` : ''}`,
        { cache: 'no-store' },
      );
      if (res.status === 404 && s) {
        // A stale secret: fall back to the open view of the same number.
        const open = await fetch(`/api/public/tickets/${encodeURIComponent(code)}`, {
          cache: 'no-store',
        });
        if (open.ok) {
          setSecret(null);
          setState({ phase: 'minimal', data: await open.json() });
          return;
        }
      }
      if (res.status === 404) return setState({ phase: 'missing' });
      if (!res.ok) return setState({ phase: 'error' });
      let data = await res.json();
      if (!s && !data.steps) {
        // Opened by a Latin or lowercase number: the stored secret is kept under the canonical one.
        const stored = readTickets().find((t) => t.code === data.code)?.secret;
        if (stored) {
          const full = await fetch(
            `/api/public/tickets/${encodeURIComponent(data.code)}?s=${encodeURIComponent(stored)}`,
            { cache: 'no-store' },
          );
          if (full.ok) {
            s = stored;
            setSecret(stored);
            data = await full.json();
          }
        }
      }
      if (s && data.steps) {
        // Once the secret is remembered on this device, keep it out of the address
        // bar (history, screenshots, a shared link), keep the path. If storage
        // failed, the link with ?s= is the only way back: leave it.
        const stored = rememberTicket({ code: data.code, secret: s });
        const url = new URL(window.location.href);
        if (stored && url.searchParams.has('s')) {
          url.searchParams.delete('s');
          window.history.replaceState(
            window.history.state,
            '',
            `${url.pathname}${url.search}${url.hash}`,
          );
        }
        setState({ phase: 'full', data });
      } else {
        setState({ phase: 'minimal', data });
      }
    } catch {
      setState({ phase: 'error' });
    }
  }, [code]);

  useEffect(() => {
    load();
  }, [load]);

  if (state.phase === 'loading') {
    return <p className="text-[14px] text-city-muted">Загрузка…</p>;
  }
  if (state.phase === 'missing') return <NotFound />;
  if (state.phase === 'error') {
    return (
      <div className={panel}>
        <p className="text-[15px] text-city-text">Не удалось загрузить статус. Повторите позже.</p>
        <button type="button" onClick={load} className={`${button} mt-4`}>
          Обновить
        </button>
      </div>
    );
  }

  const { data } = state;
  if (state.phase === 'minimal') {
    return (
      <div className={panel}>
        <div className="text-[13px] text-city-subtle">Обращение</div>
        <h1 className="text-[28px] font-semibold text-city-text">{data.code}</h1>
        <div className="mt-3">
          <StagePill stage={data.stage} />
        </div>
        <p className="mt-3 text-[14px] text-city-muted">Обновлено {formatDate(data.updated_at)}</p>
        <p className="mt-4 text-[14px] text-city-muted">
          Подробности доступны по ссылке из «Мои обращения».
        </p>
        <Link href="/my" className={`${button} mt-4`}>
          Мои обращения
        </Link>
      </div>
    );
  }

  const overdue = data.due_at && !DONE.has(data.stage) && new Date(data.due_at) < new Date();
  const tg = secret ? ticketDeepLink({ code: data.code, secret }, BOT) : null;

  return (
    <div className="space-y-4">
      <div className={panel}>
        <div className="text-[13px] text-city-subtle">{KIND_LABELS[data.kind] ?? 'Обращение'}</div>
        <h1 className="text-[28px] font-semibold text-city-text">{data.code}</h1>
        <div className="mt-3">
          <StagePill stage={data.stage} />
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-[14px] sm:grid-cols-2">
          {data.service ? (
            <div>
              <dt className="text-city-subtle">Служба</dt>
              <dd className="text-city-text">{data.service}</dd>
            </div>
          ) : null}
          {data.due_at ? (
            <div>
              <dt className="text-city-subtle">Срок</dt>
              <dd className="text-city-text">
                {formatDate(data.due_at)}
                {overdue ? <span className="ml-2 font-medium text-red-700">Срок истёк</span> : null}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      {answered ? (
        <div className={panel}>
          <p className="text-[15px] font-medium text-city-text">
            {answered === 'reopened' ? 'Вернули в работу' : 'Спасибо, ответ учтён'}
          </p>
        </div>
      ) : data.can_confirm && secret ? (
        <div className={panel}>
          <Confirm
            code={data.code}
            secret={secret}
            onDone={(stage) => {
              setAnswered(stage);
              load();
            }}
          />
        </div>
      ) : null}

      <div className={panel}>
        <h2 className="text-[17px] font-semibold text-city-text">Ход работы</h2>
        <Timeline steps={data.steps ?? []} />
      </div>

      {data.photo_after ? (
        <div className={panel}>
          <h2 className="text-[17px] font-semibold text-city-text">Фото после работ</h2>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={data.photo_after}
            alt="Фото после работ"
            className="mt-3 max-h-[420px] w-full rounded-[10px] border border-city-border object-cover"
          />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {tg ? (
          <a href={tg} target="_blank" rel="noreferrer" className={button}>
            Подписаться в Telegram
          </a>
        ) : null}
        <Link href="/my" className={button}>
          Мои обращения
        </Link>
      </div>
    </div>
  );
}
