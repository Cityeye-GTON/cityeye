'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { LocateFixed, MapPin } from 'lucide-react';
import { MapPanel } from '../ui/MapPanel';
import { PhotoPicker } from '../ui/PhotoPicker';
import {
  closeWasteTask,
  createTelegramInvite,
  getTelegramConnections,
  importWasteSites,
  reviewWasteTask,
  submitSiteStatus,
} from '../../lib/client/api';
import { buildPhotoComposite } from '../../lib/client/photoComposite';
import { uploadPhoto } from '../../lib/client/photoUpload';
import { downloadSiteStickers } from '../../lib/client/siteStickers';
import { parseCsv, rowsToSites } from '../../lib/waste/importRows';
import {
  describeSiteStatus,
  describeTaskDeadline,
  findNearestSite,
  matchesSiteSearch,
  PHOTO_CHECK_LABELS,
  RULE_LABELS,
  sortTasksForWork,
  SITE_STATUSES,
  TASK_STATUS_LABELS,
} from '../../lib/waste/rules';
import SummaryScreen from './SummaryScreen';
import { useWasteWorkspace } from './useWasteWorkspace';

const SiteMap = dynamic(() => import('./SiteMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-city-surface2" />,
});

const STAFF_ROLES = ['inspector', 'akimat'];
const CLOSING_ROLES = ['carrier', ...STAFF_ROLES];
const GEOLOCATION_TIMEOUT_MS = 10_000;

function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatusDot({ color }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
      style={{ background: color }}
    />
  );
}

function ErrorText({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-2 text-[13px] text-rose-700">
      {children}
    </p>
  );
}

function PhotoLink({ url, label }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={label}
        loading="lazy"
        className="h-28 w-full rounded-lg border border-city-border object-cover"
      />
      <span className="mt-1 block text-[12px] text-city-muted">{label}</span>
    </a>
  );
}

function SiteStatusForm({ site, roleId, onDone }) {
  const [status, setStatus] = useState(null);
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const photoUrl = await uploadPhoto(file, { prefix: 'site' });
      const response = await submitSiteStatus(site.id, { status, photo_url: photoUrl }, roleId);
      setResult(response);
      setStatus(null);
      setFile(null);
      await onDone();
    } catch (submitError) {
      setError(submitError.message || 'Не удалось отправить');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 border-t border-city-border pt-4">
      <div className="text-[13px] font-semibold text-city-text">Сообщить статус</div>
      <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Статус площадки">
        {Object.entries(SITE_STATUSES).map(([id, meta]) => (
          <button
            key={id}
            type="button"
            aria-pressed={status === id}
            onClick={() => setStatus(id)}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-[12px] font-medium ${
              status === id
                ? 'border-gov-600 bg-gov-600 text-white'
                : 'border-city-border bg-white text-city-text'
            }`}
          >
            <StatusDot color={meta.color} />
            {meta.label}
          </button>
        ))}
      </div>

      <div className="mt-2">
        <PhotoPicker file={file} onChange={setFile} label="Сделать фото (обязательно)" />
      </div>

      <div className="sticky -bottom-4 -mx-4 mt-2 bg-white px-4 py-2 lg:static lg:mx-0 lg:px-0 lg:py-0">
        <button
          type="button"
          disabled={!status || !file || saving}
          onClick={submit}
          className="min-h-12 w-full rounded-lg bg-gov-600 px-3 py-2 text-[14px] font-semibold text-white disabled:opacity-50"
        >
          {saving ? 'Отправляем…' : 'Отправить'}
        </button>
      </div>

      <ErrorText>{error}</ErrorText>
      {result && !error && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          Статус обновлён.{result.task_created ? ' Перевозчику создано задание.' : ''}
        </p>
      )}
    </div>
  );
}

function MapScreen({ direction, data, roleId, refresh }) {
  // A link from the sites list can open with a site selected.
  const [selectedId, setSelectedId] = useState(() =>
    new URLSearchParams(window.location.search).get('site'),
  );
  const [panelOpen, setPanelOpen] = useState(() => Boolean(selectedId));
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState(null);
  const selected = data.sites.find((site) => site.id === selectedId) ?? null;
  const selectedStatus = selected ? describeSiteStatus(selected, data.settings) : null;

  function selectSite(siteId) {
    setSelectedId(siteId);
    setPanelOpen(true);
  }

  function selectNearest() {
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const nearest = findNearestSite(data.sites, coords.latitude, coords.longitude);
        if (nearest) selectSite(nearest.id);
        setLocating(false);
      },
      () => {
        setLocateError('Не удалось определить место. Разрешите геолокацию или выберите на карте.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: GEOLOCATION_TIMEOUT_MS },
    );
  }

  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <div className="relative min-h-[420px] flex-1 overflow-hidden">
        <div className="absolute inset-0">
          <SiteMap
            center={[direction.map_lat, direction.map_lng]}
            zoom={direction.map_zoom}
            sites={data.sites}
            settings={data.settings}
            selectedId={selectedId}
            onSelect={selectSite}
          />
        </div>
        <ul className="absolute left-2 right-2 top-2 flex flex-wrap gap-x-3 gap-y-0.5 rounded-lg border border-city-border bg-white/95 px-2.5 py-1.5 text-[11px] text-city-text shadow-sm sm:left-14 sm:right-auto sm:flex-col sm:text-[12px]">
          {Object.entries(SITE_STATUSES).map(([id, meta]) => (
            <li key={id} className="flex items-center gap-1.5">
              <StatusDot color={meta.color} />
              {meta.label}
            </li>
          ))}
          <li className="flex items-center gap-1.5 text-city-muted">
            <StatusDot color="#94a3b8" />
            Нет свежих данных
          </li>
        </ul>
        {data.sites.length > 0 && (
          <button
            type="button"
            disabled={locating}
            onClick={selectNearest}
            className="absolute bottom-[68px] right-2 flex min-h-12 items-center gap-1.5 rounded-full bg-gov-600 px-4 text-[13px] font-semibold text-white shadow-matte-lg disabled:opacity-70 sm:bottom-14 lg:bottom-12"
          >
            <LocateFixed size={18} aria-hidden="true" />
            {locating ? 'Ищем…' : 'Ближайшая площадка'}
          </button>
        )}
        {data.sites.length === 0 && (
          <div className="pointer-events-none absolute inset-x-3 bottom-20 flex justify-center">
            <div className="rounded-full border border-city-border bg-white/95 px-4 py-2 text-[13px] text-city-muted shadow-sm">
              Площадки появятся здесь после импорта списка.
            </div>
          </div>
        )}
      </div>

      <MapPanel
        title={
          selected ? `${selected.code} · ${selectedStatus.label}` : 'Выберите площадку на карте'
        }
        open={panelOpen}
        onToggle={() => setPanelOpen((value) => !value)}
      >
        <ErrorText>{locateError}</ErrorText>
        {!selected ? (
          <div className="flex items-start gap-2 text-[14px] text-city-muted">
            <MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            Нажмите на метку или кнопку «Ближайшая площадка», чтобы увидеть статус и сообщить новый.
          </div>
        ) : (
          <>
            <div className="text-[12px] text-city-muted">
              {selected.code} · контейнеров: {selected.container_count}
            </div>
            <div className="mt-0.5 text-[16px] font-semibold text-city-text">
              {selected.address}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[14px] text-city-text">
              <StatusDot color={selectedStatus.color} />
              {selectedStatus.label}
              {selectedStatus.stale && <span className="text-city-muted">· статус устарел</span>}
            </div>
            <div className="mt-1 text-[12px] text-city-muted">
              Обновлено: {formatDateTime(selected.status_at)}
            </div>
            {selected.status_photo_url && (
              <div className="mt-3">
                <PhotoLink url={selected.status_photo_url} label="Последнее фото" />
              </div>
            )}
            <SiteStatusForm key={selected.id} site={selected} roleId={roleId} onDone={refresh} />
          </>
        )}
      </MapPanel>
    </div>
  );
}

function ImportPanel({ slug, roleId, onDone }) {
  const inputRef = useRef(null);
  const [parsed, setParsed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function readFile(file) {
    setParsed(null);
    setResult(null);
    setError(null);
    if (!file) return;

    try {
      let table;
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        table = await readSheet(file);
      } else {
        table = parseCsv(await file.text());
      }
      setParsed(rowsToSites(table));
    } catch {
      setError('Не удалось прочитать файл. Нужен CSV или Excel (.xlsx).');
    }
  }

  async function runImport() {
    setBusy(true);
    setError(null);
    try {
      const response = await importWasteSites(slug, parsed.sites, roleId);
      setResult(response);
      setParsed(null);
      if (inputRef.current) inputRef.current.value = '';
      await onDone();
    } catch (importError) {
      setError(importError.message || 'Не удалось импортировать');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">Импорт списка</h2>
      <p className="mt-1 text-[13px] text-city-muted">
        CSV или Excel с колонками: адрес, широта, долгота, контейнеры. Повторный импорт обновит
        площадки с теми же адресами.
      </p>
      <input
        ref={inputRef}
        type="file"
        aria-label="Файл со списком площадок"
        accept=".csv,.xlsx"
        onChange={(event) => readFile(event.target.files?.[0])}
        className="mt-3 block w-full max-w-full text-[13px]"
      />

      {parsed && (
        <div className="mt-3 text-[13px]">
          <div className="text-city-text">Готово к импорту: {parsed.sites.length}</div>
          {parsed.errors.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-rose-700">
              {parsed.errors.slice(0, 10).map((line) => (
                <li key={line}>{line}</li>
              ))}
              {parsed.errors.length > 10 && <li>и ещё {parsed.errors.length - 10}</li>}
            </ul>
          )}
          {parsed.sites.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={runImport}
              className="mt-2 min-h-11 rounded-lg bg-gov-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Импортируем…' : `Импортировать (${parsed.sites.length})`}
            </button>
          )}
        </div>
      )}

      <ErrorText>{error}</ErrorText>
      {result && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          Добавлено: {result.inserted}, обновлено: {result.updated}.
        </p>
      )}
    </section>
  );
}

function StickersPanel({ direction, data }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      await downloadSiteStickers(data.sites, data.telegramBotUsername, `qr-${direction.slug}.pdf`);
    } catch {
      setError('Не удалось создать PDF');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">Наклейки с QR-кодами</h2>
      <p className="mt-1 text-[13px] text-city-muted">
        PDF для печати: по одной наклейке на площадку. Код открывает Telegram-бот с этой площадкой.
      </p>
      {data.telegramBotUsername ? (
        <button
          type="button"
          disabled={busy || data.sites.length === 0}
          onClick={download}
          className="mt-3 min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Создаём PDF…' : `Скачать PDF (${data.sites.length})`}
        </button>
      ) : (
        <p className="mt-3 text-[13px] text-amber-800">
          Telegram-бот ещё не подключён, поэтому наклейки пока недоступны.
        </p>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

const TELEGRAM_INVITES = [
  {
    purpose: 'carrier',
    label: 'Подключить перевозчика',
    countKey: 'carriers',
    countLabel: 'Перевозчиков подключено',
  },
  {
    purpose: 'escalation',
    label: 'Подключить ответственного',
    countKey: 'escalation',
    countLabel: 'Ответственный за эскалации',
  },
];

function TelegramPanel({ direction, roleId }) {
  const [connections, setConnections] = useState(null);
  const [invite, setInvite] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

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
        Перевозчик получает новые задания, ответственный в акимате — просроченные. Ссылка работает
        один раз и 7 дней.
      </p>
      <ul className="mt-2 text-[13px] text-city-text">
        {TELEGRAM_INVITES.map((item) => (
          <li key={item.purpose}>
            {item.countLabel}: {connections[item.countKey]}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {TELEGRAM_INVITES.map((item) => (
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
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

function SitesScreen({ direction, data, roleId, refresh }) {
  const [query, setQuery] = useState('');
  const sites = data.sites.filter((site) => matchesSiteSearch(site, query));

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 p-4">
      <h1 className="text-[24px] font-bold text-city-text">Площадки</h1>
      {data.sites.length > 0 && (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Поиск площадки"
          placeholder="Поиск по адресу или коду"
          className="min-h-12"
        />
      )}
      {data.sites.length === 0 && <p className="text-[14px] text-city-muted">Площадок пока нет.</p>}
      {data.sites.length > 0 && sites.length === 0 && (
        <p className="text-[14px] text-city-muted">Ничего не найдено.</p>
      )}

      {sites.length > 0 && (
        <>
          <ul className="flex flex-col gap-2 sm:hidden">
            {sites.map((site) => {
              const status = describeSiteStatus(site, data.settings);
              return (
                <li key={site.id}>
                  <Link
                    href={`/d/${direction.slug}?site=${site.id}`}
                    className="block min-h-14 rounded-xl border border-city-border bg-white px-4 py-3"
                  >
                    <span className="block text-[15px] font-medium text-city-text">
                      {site.address}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-city-muted">
                      <StatusDot color={status.color} />
                      {status.label}
                      {status.stale && ' (устарел)'} · {site.code} · контейнеров:{' '}
                      {site.container_count}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="hidden overflow-x-auto rounded-xl border border-city-border bg-white sm:block">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="text-city-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Код
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Адрес
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Контейнеры
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Статус
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Обновлено
                  </th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => {
                  const status = describeSiteStatus(site, data.settings);
                  return (
                    <tr key={site.id} className="border-t border-city-border">
                      <td className="px-3 py-2 text-city-muted">{site.code}</td>
                      <td className="px-3 py-2">
                        <Link
                          href={`/d/${direction.slug}?site=${site.id}`}
                          className="text-city-text underline underline-offset-2"
                        >
                          {site.address}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-city-text">{site.container_count}</td>
                      <td className="px-3 py-2 text-city-text">
                        <span className="flex items-center gap-1.5">
                          <StatusDot color={status.color} />
                          {status.label}
                          {status.stale && <span className="text-city-muted">(устарел)</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-city-muted">
                        {formatDateTime(site.status_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {STAFF_ROLES.includes(roleId) && (
        <ImportPanel slug={direction.slug} roleId={roleId} onDone={refresh} />
      )}
      {STAFF_ROLES.includes(roleId) && <StickersPanel direction={direction} data={data} />}
      {STAFF_ROLES.includes(roleId) && <TelegramPanel direction={direction} roleId={roleId} />}
    </div>
  );
}

function CloseTaskForm({ task, roleId, onDone }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function close() {
    setBusy(true);
    setError(null);
    try {
      const [afterUrl, composite] = await Promise.all([
        uploadPhoto(file, { prefix: 'after' }),
        buildPhotoComposite(task.before_photo_url, file),
      ]);
      await closeWasteTask(task.id, { after_photo_url: afterUrl, composite }, roleId);
      await onDone();
    } catch (closeError) {
      setError(closeError.message || 'Не удалось закрыть задание');
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2 sm:max-w-[420px]">
      <PhotoPicker file={file} onChange={setFile} label="Сделать фото «после»" />
      <button
        type="button"
        disabled={!file || busy}
        onClick={close}
        className="min-h-12 w-full rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Отправляем…' : 'Закрыть задание'}
      </button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function ReviewButtons({ task, roleId, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function decide(approve) {
    setBusy(true);
    setError(null);
    try {
      await reviewWasteTask(task.id, { approve }, roleId);
      await onDone();
    } catch (reviewError) {
      setError(reviewError.message || 'Не удалось сохранить решение');
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={busy}
          onClick={() => decide(true)}
          className="min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          Подтвердить вывоз
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => decide(false)}
          className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-semibold text-city-text disabled:opacity-50"
        >
          Вернуть в работу
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function TaskCard({ task, site, roleId, onDone }) {
  const deadline = describeTaskDeadline(task);

  return (
    <article className="rounded-xl border border-city-border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12px] text-city-muted">{site?.code ?? '—'}</div>
          <h2 className="text-[15px] font-semibold text-city-text">{site?.address ?? '—'}</h2>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[12px] font-medium">
          <span className="rounded-full bg-city-surface2 px-2.5 py-1 text-city-text">
            {TASK_STATUS_LABELS[task.status]}
          </span>
          {task.escalated_at && task.status !== 'done' && (
            <span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-700">
              Эскалация в акимат
            </span>
          )}
        </div>
      </div>

      <div className="mt-1 text-[13px] text-city-muted">
        Создано {formatDateTime(task.created_at)} ·{' '}
        <span className={deadline.overdue ? 'font-semibold text-rose-700' : ''}>
          {deadline.text}
        </span>
        {task.report_count > 1 && ` · обращений: ${task.report_count}`}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-[420px]">
        <PhotoLink url={task.before_photo_url} label="До" />
        <PhotoLink url={task.after_photo_url} label="После" />
      </div>

      {task.photo_check && (
        <div className="mt-3 rounded-lg bg-city-surface2 px-3 py-2 text-[13px] text-city-text">
          <div className="font-medium">{PHOTO_CHECK_LABELS[task.photo_check]}</div>
          {task.photo_check_note && (
            <div className="mt-0.5 text-city-muted">{task.photo_check_note}</div>
          )}
          <div className="mt-0.5 text-[12px] text-city-muted">
            Это подсказка. Решение принимает сотрудник.
          </div>
        </div>
      )}

      {task.status === 'open' && CLOSING_ROLES.includes(roleId) && (
        <CloseTaskForm task={task} roleId={roleId} onDone={onDone} />
      )}
      {task.status === 'needs_review' && STAFF_ROLES.includes(roleId) && (
        <ReviewButtons task={task} roleId={roleId} onDone={onDone} />
      )}
    </article>
  );
}

const TASK_FILTERS = [
  { id: 'active', label: 'Активные', match: (task) => task.status !== 'done' },
  {
    id: 'overdue',
    label: 'Просроченные',
    match: (task) => describeTaskDeadline(task).overdue,
  },
  { id: 'review', label: 'На проверке', match: (task) => task.status === 'needs_review' },
  { id: 'done', label: 'Закрытые', match: (task) => task.status === 'done' },
];

function TasksScreen({ data, roleId, refresh }) {
  const [filterId, setFilterId] = useState('active');
  const [query, setQuery] = useState('');
  const sitesById = useMemo(() => new Map(data.sites.map((site) => [site.id, site])), [data.sites]);
  const filter = TASK_FILTERS.find((item) => item.id === filterId);
  const tasks = sortTasksForWork(data.tasks.filter(filter.match)).filter((task) =>
    matchesSiteSearch(sitesById.get(task.site_id), query),
  );

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-3 p-4">
      <h1 className="text-[24px] font-bold text-city-text">Задания</h1>
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Поиск задания"
        placeholder="Поиск по адресу или коду"
        className="min-h-12"
      />
      <div
        className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
        role="group"
        aria-label="Фильтр заданий"
      >
        {TASK_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={filterId === item.id}
            onClick={() => setFilterId(item.id)}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] ${
              filterId === item.id
                ? 'bg-gov-600 text-white'
                : 'border border-city-border bg-white text-city-muted hover:text-city-text'
            }`}
          >
            {item.label} ({data.tasks.filter(item.match).length})
          </button>
        ))}
      </div>
      {tasks.length === 0 ? (
        <p className="text-[14px] text-city-muted">Заданий нет.</p>
      ) : (
        tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            site={sitesById.get(task.site_id)}
            roleId={roleId}
            onDone={refresh}
          />
        ))
      )}
    </div>
  );
}

function LogScreen({ data }) {
  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-3 p-4">
      <h1 className="text-[24px] font-bold text-city-text">Журнал</h1>
      {data.log.length === 0 ? (
        <p className="text-[14px] text-city-muted">Записей пока нет.</p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-city-border bg-white">
          {data.log.map((entry) => (
            <li key={entry.id} className="border-t border-city-border px-4 py-3 first:border-t-0">
              <div className="text-[14px] text-city-text">{entry.summary}</div>
              <div className="mt-0.5 text-[12px] text-city-muted">
                {formatDateTime(entry.created_at)} ·{' '}
                {entry.is_automatic ? 'Автоматически' : 'Сотрудник'} · Правило:{' '}
                {RULE_LABELS[entry.rule] ?? entry.rule}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SCREENS = { map: MapScreen, sites: SitesScreen, tasks: TasksScreen, log: LogScreen };

export default function WasteWorkspace({ direction, screenId, roleId }) {
  const { data, loading, error, refresh } = useWasteWorkspace(direction.slug);
  if (screenId === 'summary') return <SummaryScreen direction={direction} />;
  const Screen = SCREENS[screenId];

  if (loading) {
    return <div className="flex-1 animate-pulse bg-city-surface2" aria-busy="true" />;
  }
  if (error || !data) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
        <p className="text-[14px] text-city-text">Не удалось загрузить данные направления.</p>
        <button
          type="button"
          onClick={refresh}
          className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px]"
        >
          Повторить
        </button>
      </div>
    );
  }

  return <Screen direction={direction} data={data} roleId={roleId} refresh={refresh} />;
}
