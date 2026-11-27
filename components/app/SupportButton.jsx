'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check } from 'lucide-react';
import { isSupported, rememberSupport, supporterId } from '../../lib/client/supporter';

// One browser tab: every button of a problem (feed card, map card) agrees,
// on the mark and on the count. detail: { problemId, supported, count }.
const EVENT = 'cityeye-supported';

function subscribe(callback) {
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

/**
 * «Поддержать» a «Голос района» problem: one vote per browser, a second press
 * takes it back. Only visible: the queue and deadlines do not change.
 * A closed problem shows its count only.
 *
 * The «supported» mark is this browser's own memory (lib/client/supporter):
 * it is not checked against the server on load, only replaced by the
 * server's answer after a press. The shown count never goes below zero.
 */
export default function SupportButton({ problemId, count = 0, closed = false, className = '' }) {
  const stored = useSyncExternalStore(
    subscribe,
    () => isSupported(problemId),
    () => false,
  );
  // While a request is out (and after it, until the list catches up): what we know.
  const [local, setLocal] = useState(null);
  const [baseCount, setBaseCount] = useState(count);
  const [busy, setBusy] = useState(false);
  // Set synchronously: a second press before React re-renders sends nothing.
  const inFlight = useRef(false);
  const [solved, setSolved] = useState(false);
  const [note, setNote] = useState('');

  // The list refreshed: its number is the newest one.
  if (count !== baseCount && !busy) {
    setBaseCount(count);
    setLocal(null);
  }

  // Another button of the same problem got the server's answer: show its count.
  useEffect(() => {
    function onSupported(event) {
      const detail = event.detail;
      if (!detail || detail.problemId !== problemId || inFlight.current) return;
      setLocal({ supported: detail.supported === true, count: Math.max(0, detail.count) });
    }
    window.addEventListener(EVENT, onSupported);
    return () => window.removeEventListener(EVENT, onSupported);
  }, [problemId]);

  useEffect(() => {
    if (!note) return undefined;
    const timer = window.setTimeout(() => setNote(''), 4000);
    return () => window.clearTimeout(timer);
  }, [note]);

  const supported = local?.supported ?? stored;
  const shown = Math.max(0, local?.count ?? baseCount);
  const label = `Поддержали: ${shown}`;

  if (closed || solved) {
    return (
      <span className={`text-[13px] text-city-muted ${className}`}>
        {solved ? `Проблема решена · ${label}` : label}
      </span>
    );
  }

  async function toggle() {
    if (inFlight.current) return;
    inFlight.current = true;
    const on = !supported;
    const before = { supported, count: shown };
    setLocal({ supported: on, count: Math.max(0, shown + (on ? 1 : -1)) });
    setBusy(true);
    setNote('');
    try {
      const res = await fetch(`/api/public/problems/${encodeURIComponent(problemId)}/support`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supporter: supporterId(), on }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const answer = {
          supported: data.supported === true,
          count: Math.max(0, Number(data.support_count) || 0),
        };
        setLocal(answer);
        rememberSupport(problemId, answer.supported);
        window.dispatchEvent(new CustomEvent(EVENT, { detail: { problemId, ...answer } }));
        return;
      }
      setLocal(before);
      if (res.status === 409) setSolved(true);
      else if (res.status === 429) setNote(data.error || 'Попробуйте позже');
      else setNote('Не получилось, попробуйте ещё раз');
    } catch {
      setLocal(before);
      setNote('Нет связи, попробуйте ещё раз');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <span className={`inline-flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={supported}
        className={`inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[13px] font-medium disabled:opacity-60 ${
          supported
            ? 'border-gov-600 bg-gov-50 text-gov-700'
            : 'border-city-border bg-white text-city-text hover:border-gov-600'
        }`}
      >
        {supported ? <Check size={14} strokeWidth={2.4} aria-hidden="true" /> : null}
        {supported ? 'Вы поддержали' : 'Поддержать'}
      </button>
      <span className="text-[13px] text-city-muted" aria-live="polite">
        {label}
      </span>
      {note ? (
        <span role="status" className="text-[12px] text-red-700">
          {note}
        </span>
      ) : null}
    </span>
  );
}
