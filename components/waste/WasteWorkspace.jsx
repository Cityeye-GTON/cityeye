'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapLegend } from '../ui/Fold';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronRight, History, LocateFixed, MapPin, Search } from 'lucide-react';
import { Drawer, FIELD, PageHeader, Pill, Tabs } from '../ui/kit';
import { OverdueHistory } from '../directions/OverdueHistory';
import { MapPanel } from '../ui/MapPanel';
import { PhotoPicker } from '../ui/PhotoPicker';
import { useDirectionNav } from '../directions/DirectionNav';
import { KeepAlive } from '../directions/KeepAlive';
import SituationScreen from '../directions/SituationScreen';
import { RuleSettingsForm } from '../directions/RuleSettingsForm';
import { TelegramLinkCard } from '../directions/TelegramLinkCard';
import { MembersPanel } from '../directions/MembersPanel';
import { TelegramPanel } from '../directions/TelegramPanel';
import { EscalationSettings } from '../directions/EscalationSettings';
import { canSeeScreen, getDirectionModule } from '../../lib/directions/modules';
import { useI18n } from '../../lib/i18n/useI18n';
import { useCityEye } from '../app/CityEyeProvider';
import {
  assignWasteTask,
  closeWasteTask,
  decideExtension,
  getDirectionCarriers,
  getDirectionExtensions,
  getSiteHistory,
  importWasteSites,
  reviewWasteTask,
  submitSiteStatus,
} from '../../lib/client/api';
import { useCachedQuery } from '../../lib/client/useCachedQuery';
import { buildPhotoComposite } from '../../lib/client/photoComposite';
import { uploadPhoto } from '../../lib/client/photoUpload';
import { downloadSiteStickers } from '../../lib/client/siteStickers';
import { parseCsv, rowsToSites } from '../../lib/waste/importRows';
import {
  buildDayRouteUrl,
  buildRouteUrl,
  orderRoute,
  describeSiteStatus,
  describeTaskDeadline,
  findNearestSite,
  matchesSiteSearch,
  siteLegendKey,
  PHOTO_CHECK_LABELS,
  PHOTO_CHECK_LABELS_KK,
  RULE_LABELS,
  RULE_LABELS_KK,
  sortTasksForWork,
  SITE_STATUSES,
  TASK_STATUS_LABELS,
  TASK_STATUS_LABELS_KK,
} from '../../lib/waste/rules';
import SummaryScreen from './SummaryScreen';
import WasteToday from './WasteToday';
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

const REPORTER_ROLES = {
  resident: 'Житель',
  inspector: 'Инспектор',
  carrier: 'Перевозчик',
  akimat: 'Акимат',
};

function SiteHistory({ site, roleId }) {
  const { t, localized } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-gov-700 underline underline-offset-2"
      >
        <History size={15} aria-hidden="true" />
        {t('site.history')}
      </button>
      {open && <SiteHistoryList site={site} roleId={roleId} t={t} localized={localized} />}
    </div>
  );
}

function SiteHistoryList({ site, roleId, t, localized }) {
  const fetcher = useCallback(() => getSiteHistory(site.id, roleId), [site.id, roleId]);
  const { data, error, loading } = useCachedQuery(`site-history:${site.id}`, fetcher);
  const roles = getDirectionModule('waste_sites').roles;

  if (loading) {
    return <div className="mt-1 h-16 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />;
  }
  if (error) return <ErrorText>{t('site.historyFailed')}</ErrorText>;
  if (data.length === 0) {
    return <p className="mt-1 text-[13px] text-city-muted">{t('site.historyEmpty')}</p>;
  }

  return (
    <ul className="mt-1 divide-y divide-city-border">
      {data.map((report) => {
        const status = SITE_STATUSES[report.status];
        const role = roles.find((item) => item.id === report.reporter_role);
        return (
          <li key={report.id} className="flex items-center gap-3 py-2 text-[13px]">
            {report.photo_url && (
              <a href={report.photo_url} target="_blank" rel="noreferrer" className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={report.photo_url}
                  alt=""
                  loading="lazy"
                  className="h-12 w-12 rounded-lg border border-city-border object-cover"
                />
              </a>
            )}
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-medium text-city-text">
                {status && <StatusDot color={status.color} />}
                {status ? localized(status) : report.status}
              </span>
              <span className="block text-[12px] text-city-muted">
                {formatDateTime(report.created_at)} ·{' '}
                {role ? localized(role) : (REPORTER_ROLES[report.reporter_role] ?? '—')}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function SiteStatusForm({ site, roleId, onDone }) {
  const [status, setStatus] = useState(null);
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const { t, localized, errorText } = useI18n();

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
      setError(errorText(submitError, 'waste.sendFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 border-t border-city-border pt-4">
      <div className="text-[13px] font-semibold text-city-text">{t('waste.report')}</div>
      <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label={t('waste.statusGroup')}>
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
            {localized(meta)}
          </button>
        ))}
      </div>

      <div className="mt-2">
        <PhotoPicker file={file} onChange={setFile} label={t('waste.takePhoto')} />
      </div>

      <div className="sticky -bottom-4 -mx-4 mt-2 bg-white px-4 py-2 lg:static lg:mx-0 lg:px-0 lg:py-0">
        <button
          type="button"
          disabled={!status || !file || saving}
          onClick={submit}
          className="min-h-12 w-full rounded-lg bg-gov-600 px-3 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {saving ? t('waste.sending') : t('waste.send')}
        </button>
      </div>

      <ErrorText>{error}</ErrorText>
      {result && !error && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('waste.updated')}
          {result.task_created ? ` ${t('waste.taskCreated')}` : ''}
        </p>
      )}
    </div>
  );
}

function MapScreen({ direction, data, roleId, refresh, active, navKey }) {
  // A link from the sites list can open with a site selected.
  const [selectedId, setSelectedId] = useState(() =>
    new URLSearchParams(window.location.search).get('site'),
  );
  const [panelOpen, setPanelOpen] = useState(() => Boolean(selectedId));
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState(null);
  const [legendFilter, setLegendFilter] = useState(null);

  useEffect(() => {
    if (!active) return;
    const params = new URLSearchParams(window.location.search);
    // The address is the outside system here: a link asked for these sites.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (params.get('status')) setLegendFilter(params.get('status'));
    const site = params.get('site');
    if (!site) return;
    // The address is the outside system here: a link just opened a site.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedId(site);
    setPanelOpen(true);
  }, [active, navKey]);

  const { t, localized } = useI18n();
  const selected = data.sites.find((site) => site.id === selectedId) ?? null;
  const selectedStatus = selected ? describeSiteStatus(selected, data.settings) : null;
  const legendCounts = {};
  for (const site of data.sites) {
    const key = siteLegendKey(site, data.settings);
    legendCounts[key] = (legendCounts[key] ?? 0) + 1;
  }
  const shownSites = legendFilter
    ? data.sites.filter((site) => siteLegendKey(site, data.settings) === legendFilter)
    : data.sites;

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
        setLocateError(t('waste.locateFailed'));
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
            sites={shownSites}
            settings={data.settings}
            selectedId={selectedId}
            onSelect={selectSite}
          />
        </div>
        <MapLegend storageKey="waste-legend">
          {[
            ...Object.entries(SITE_STATUSES).map(([id, meta]) => ({
              id,
              color: meta.color,
              label: localized(meta),
            })),
            { id: 'stale', color: '#94a3b8', label: t('waste.noFresh') },
          ].map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                aria-pressed={legendFilter === entry.id}
                onClick={() =>
                  setLegendFilter((current) => (current === entry.id ? null : entry.id))
                }
                className={`flex min-h-7 items-center gap-1.5 rounded-full px-1.5 ${
                  legendFilter === entry.id ? 'bg-gov-600 font-semibold text-white' : ''
                }`}
              >
                <StatusDot color={entry.color} />
                {entry.label} ({legendCounts[entry.id] ?? 0})
              </button>
            </li>
          ))}
        </MapLegend>
        {data.sites.length > 0 && (
          <button
            type="button"
            disabled={locating}
            onClick={selectNearest}
            className="absolute bottom-[68px] right-2 flex min-h-12 items-center gap-1.5 rounded-full bg-gov-600 px-4 text-[13px] font-semibold text-white shadow-matte-lg disabled:opacity-70 sm:bottom-14 lg:bottom-12"
          >
            <LocateFixed size={18} aria-hidden="true" />
            {locating ? t('waste.searching') : t('waste.nearest')}
          </button>
        )}
        {data.sites.length === 0 && (
          <div className="pointer-events-none absolute inset-x-3 bottom-20 flex justify-center">
            <div className="rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] text-city-muted">
              {t('waste.empty')}
            </div>
          </div>
        )}
      </div>

      <MapPanel
        title={selected ? `${selected.code} · ${localized(selectedStatus)}` : t('waste.choose')}
        open={panelOpen}
        onToggle={() => setPanelOpen((value) => !value)}
      >
        <ErrorText>{locateError}</ErrorText>
        {!selected ? (
          <div className="flex items-start gap-2 text-[14px] text-city-muted">
            <MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            {t('waste.hint')}
          </div>
        ) : (
          <>
            <div className="text-[12px] text-city-muted">
              {selected.code} · {t('waste.containers', { n: selected.container_count })}
            </div>
            <div className="mt-0.5 text-[16px] font-semibold text-city-text">
              {selected.address}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[14px] text-city-text">
              <StatusDot color={selectedStatus.color} />
              {localized(selectedStatus)}
              {selectedStatus.stale && (
                <span className="text-city-muted">· {t('waste.stale')}</span>
              )}
            </div>
            <div className="mt-1 text-[12px] text-city-muted">
              {t('waste.updatedAt', { time: formatDateTime(selected.status_at) })}
            </div>
            <a
              href={buildRouteUrl(selected)}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex min-h-11 items-center text-[13px] font-medium text-gov-700 underline underline-offset-2"
            >
              {t('task.route')}
            </a>
            {selected.status_photo_url && (
              <div className="mt-3">
                <PhotoLink url={selected.status_photo_url} label={t('waste.lastPhoto')} />
              </div>
            )}
            {CLOSING_ROLES.includes(roleId) && (
              <SiteHistory key={`history-${selected.id}`} site={selected} roleId={roleId} />
            )}
            <SiteStatusForm key={selected.id} site={selected} roleId={roleId} onDone={refresh} />
          </>
        )}
      </MapPanel>
    </div>
  );
}

function ImportPanel({ slug, roleId, onDone }) {
  const { lang, t, errorText } = useI18n();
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
      setParsed(rowsToSites(table, lang));
    } catch {
      setError(t('import.sitesReadFailed'));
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
      setError(errorText(importError, 'import.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('import.title')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('import.sitesHelp')}</p>
      <input
        ref={inputRef}
        type="file"
        aria-label={t('import.sitesFile')}
        accept=".csv,.xlsx"
        onChange={(event) => readFile(event.target.files?.[0])}
        className="mt-3 block w-full max-w-full text-[13px]"
      />

      {parsed && (
        <div className="mt-3 text-[13px]">
          <div className="text-city-text">{t('import.ready', { n: parsed.sites.length })}</div>
          {parsed.errors.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-rose-700">
              {parsed.errors.slice(0, 10).map((line) => (
                <li key={line}>{line}</li>
              ))}
              {parsed.errors.length > 10 && (
                <li>{t('import.more', { n: parsed.errors.length - 10 })}</li>
              )}
            </ul>
          )}
          {parsed.sites.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={runImport}
              className="mt-2 min-h-11 rounded-lg bg-gov-600 px-4 py-2 font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
            >
              {busy ? t('import.importing') : t('import.run', { n: parsed.sites.length })}
            </button>
          )}
        </div>
      )}

      <ErrorText>{error}</ErrorText>
      {result && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('import.sitesResult', { inserted: result.inserted, updated: result.updated })}
        </p>
      )}
    </section>
  );
}

function StickersPanel({ direction, data }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      await downloadSiteStickers(data.sites, data.telegramBotUsername, `qr-${direction.slug}.pdf`);
    } catch {
      setError(t('stickers.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('stickers.title')}</h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('stickers.help')}</p>
      {data.telegramBotUsername ? (
        <button
          type="button"
          disabled={busy || data.sites.length === 0}
          onClick={download}
          className="mt-3 min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {busy ? t('stickers.busy') : t('stickers.download', { n: data.sites.length })}
        </button>
      ) : (
        <p className="mt-3 text-[13px] text-amber-800">{t('stickers.noBot')}</p>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

function SitesScreen({ direction, data, roleId, refresh }) {
  const { onLinkClick } = useDirectionNav();
  const openSite = (event, site) => onLinkClick(event, 'map', { search: `?site=${site.id}` });
  const { t, localized } = useI18n();
  const [query, setQuery] = useState('');
  const sites = data.sites.filter((site) => matchesSiteSearch(site, query));

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('sites.title')}
      </h1>
      {data.sites.length > 0 && (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t('sites.search')}
          placeholder={t('common.searchPlaceholder')}
          className="min-h-12"
        />
      )}
      {data.sites.length === 0 && <p className="text-[14px] text-city-muted">{t('sites.none')}</p>}
      {data.sites.length > 0 && sites.length === 0 && (
        <p className="text-[14px] text-city-muted">{t('common.notFound')}</p>
      )}

      {sites.length > 0 && (
        <>
          <ul className="flex flex-col gap-2 sm:hidden">
            {sites.map((site) => {
              const status = describeSiteStatus(site, data.settings);
              return (
                <li key={site.id}>
                  <Link
                    href={`/d/${direction.slug}/map?site=${site.id}`}
                    prefetch={false}
                    onClick={(event) => openSite(event, site)}
                    className="block min-h-14 rounded-xl border border-city-border bg-white px-4 py-3"
                  >
                    <span className="block text-[15px] font-medium text-city-text">
                      {site.address}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-city-muted">
                      <StatusDot color={status.color} />
                      {localized(status)}
                      {status.stale && ` (${t('waste.staleShort')})`} · {site.code} ·{' '}
                      {t('waste.containers', { n: site.container_count })}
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
                    {t('sites.colCode')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('sites.colAddress')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('sites.colContainers')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('sites.colStatus')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('sites.colUpdated')}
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
                          href={`/d/${direction.slug}/map?site=${site.id}`}
                          prefetch={false}
                          onClick={(event) => openSite(event, site)}
                          className="text-city-text underline underline-offset-2"
                        >
                          {site.address}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-city-text">{site.container_count}</td>
                      <td className="px-3 py-2 text-city-text">
                        <span className="flex items-center gap-1.5">
                          <StatusDot color={status.color} />
                          {localized(status)}
                          {status.stale && (
                            <span className="text-city-muted">({t('waste.staleShort')})</span>
                          )}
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
    </div>
  );
}

function CloseTaskForm({ task, roleId, onDone }) {
  const { t, errorText } = useI18n();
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
      setError(errorText(closeError, 'task.closeFailed'));
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2 sm:max-w-[420px]">
      <PhotoPicker file={file} onChange={setFile} label={t('task.afterPhoto')} />
      <button
        type="button"
        disabled={!file || busy}
        onClick={close}
        className="min-h-12 w-full rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
      >
        {busy ? t('waste.sending') : t('task.close')}
      </button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function ReviewButtons({ task, roleId, onDone }) {
  const { t, errorText } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reason, setReason] = useState('');

  async function decide(approve) {
    setBusy(true);
    setError(null);
    try {
      await reviewWasteTask(task.id, { approve, note: approve ? null : reason.trim() }, roleId);
      await onDone();
    } catch (reviewError) {
      setError(errorText(reviewError, 'task.reviewFailed'));
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <label className="mb-2 block text-[13px] text-city-muted">
        {t('task.returnReason')}
        <input
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          className="mt-1 min-h-11 w-full rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text"
        />
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={busy}
          onClick={() => decide(true)}
          className="min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {t('task.confirm')}
        </button>
        <button
          type="button"
          disabled={busy || !reason.trim()}
          onClick={() => decide(false)}
          className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-semibold text-city-text disabled:opacity-50"
        >
          {t('task.return')}
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function TaskAssignee({ task, carriers, roleId, onDone }) {
  const { t, errorText } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const current = carriers.find((item) => item.id === task.assignee_id);
  const carrierName = (item) => item?.name ?? t('task.carrierNoName');

  if (!STAFF_ROLES.includes(roleId) || task.status === 'done') {
    if (!task.assignee_id) return null;
    return (
      <p className="mt-2 text-[13px] text-city-text">
        {t('task.assignee', { name: carrierName(current) })}
      </p>
    );
  }

  async function assign(event) {
    setBusy(true);
    setError(null);
    try {
      await assignWasteTask(task.id, event.target.value || null, roleId);
      await onDone();
    } catch (assignError) {
      setError(errorText(assignError, 'task.assignFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 sm:max-w-[420px]">
      <label className="block text-[13px] text-city-muted">
        {t('task.assigneeLabel')}
        <select
          value={task.assignee_id ?? ''}
          disabled={busy}
          onChange={assign}
          className="mt-1 min-h-11 w-full rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text disabled:opacity-50"
        >
          <option value="">{t('task.noAssignee')}</option>
          {carriers.map((item) => (
            <option key={item.id} value={item.id}>
              {carrierName(item)}
            </option>
          ))}
        </select>
      </label>
      {carriers.length === 0 && (
        <p className="mt-1 text-[12px] text-city-muted">{t('task.noCarriers')}</p>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** A carrier's request for more time; staff decide here or in Telegram. */
function ExtensionRequest({ request, roleId, onDone }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function decide(approve) {
    setBusy(true);
    setError(null);
    try {
      await decideExtension(request.id, approve, roleId);
      await onDone();
    } catch (decideError) {
      setError(decideError.message || t('task.extensionFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
      <div className="font-semibold">{t('task.extensionAsked', { n: request.hours })}</div>
      <div className="mt-0.5 break-words">{request.reason}</div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => decide(true)}
          className="min-h-11 rounded-lg bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
        >
          {t('task.extensionApprove')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => decide(false)}
          className="min-h-11 rounded-lg border border-gov-600 bg-white px-4 text-[14px] font-semibold text-gov-600 hover:bg-gov-50 disabled:opacity-50"
        >
          {t('task.extensionRefuse')}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}

function TaskCard({
  direction,
  task,
  site,
  carriers,
  myId,
  roleId,
  onDone,
  selected,
  onToggle,
  extension,
  onExtensionDone,
  bare = false,
}) {
  const { onLinkClick } = useDirectionNav();
  const takenByOther =
    roleId === 'carrier' && myId && task.assignee_id && task.assignee_id !== myId;
  const { lang, t } = useI18n();
  const deadline = describeTaskDeadline(task, undefined, lang);

  return (
    <article className={bare ? '' : 'rounded-xl border border-city-border bg-white p-4'}>
      {onToggle && (
        <label className="-mt-1 mb-1 inline-flex min-h-11 items-center gap-2 text-[13px] text-city-muted">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(task.id)}
            className="h-5 w-5"
          />
          {t('task.select')}
        </label>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {!bare && (
          <div className="min-w-0">
            <div className="text-[12px] text-city-muted">{site?.code ?? '—'}</div>
            <h2 className="text-[15px] font-semibold text-city-text">{site?.address ?? '—'}</h2>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 text-[12px] font-medium">
          <span className="rounded-full bg-city-surface2 px-2.5 py-1 text-city-text">
            {(lang === 'kk' ? TASK_STATUS_LABELS_KK : TASK_STATUS_LABELS)[task.status]}
          </span>
          {task.escalated_at && task.status !== 'done' && (
            <span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-700">
              {t('task.escalated')}
            </span>
          )}
        </div>
      </div>

      <div className="mt-1 text-[13px] text-city-muted">
        {t('task.created', { time: formatDateTime(task.created_at) })} ·{' '}
        <span className={deadline.overdue ? 'font-semibold text-rose-700' : ''}>
          {deadline.text}
        </span>
        {task.report_count > 1 && ` · ${t('task.reports', { n: task.report_count })}`}
      </div>

      <OverdueHistory
        slug={direction.slug}
        entity="waste_task"
        id={task.id}
        roleId={roleId}
        escalatedAt={task.escalated_at}
        formatTime={formatDateTime}
      />

      {site && (
        <div className="mt-1 flex flex-wrap gap-x-4">
          <a
            href={buildRouteUrl(site)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center text-[13px] font-medium text-gov-700 underline underline-offset-2"
          >
            {t('task.route')}
          </a>
          <a
            href={`/d/${direction.slug}/map?site=${site.id}`}
            onClick={(event) => onLinkClick(event, 'map', { search: `?site=${site.id}` })}
            className="inline-flex min-h-11 items-center text-[13px] font-medium text-gov-700 underline underline-offset-2"
          >
            {t('task.onMap')}
          </a>
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-[420px]">
        <PhotoLink url={task.before_photo_url} label={t('task.before')} />
        <PhotoLink url={task.after_photo_url} label={t('task.after')} />
      </div>

      {task.photo_check && (
        <div className="mt-3 rounded-lg bg-city-surface2 px-3 py-2 text-[13px] text-city-text">
          <div className="font-medium">
            {(lang === 'kk' ? PHOTO_CHECK_LABELS_KK : PHOTO_CHECK_LABELS)[task.photo_check]}
          </div>
          {task.photo_check_note && (
            <div className="mt-0.5 text-city-muted">{task.photo_check_note}</div>
          )}
          <div className="mt-0.5 text-[12px] text-city-muted">{t('task.hint')}</div>
        </div>
      )}

      {task.status === 'open' && task.accepted_at && (
        <p className="mt-2 text-[13px] text-emerald-800">
          {t('task.accepted', { time: formatDateTime(task.accepted_at) })}
        </p>
      )}

      {extension && task.status === 'open' && (
        <ExtensionRequest request={extension} roleId={roleId} onDone={onExtensionDone} />
      )}

      {task.status !== 'done' && task.leader_note && (
        <p className="mt-2 rounded-lg border border-gov-100 bg-gov-50 px-3 py-2 text-[13px] text-city-text">
          <span className="font-semibold">{t('task.leaderNote')}</span> {task.leader_note}
        </p>
      )}

      {task.status === 'open' && task.review_note && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {t('task.returned', { reason: task.review_note })}
        </p>
      )}

      <TaskAssignee task={task} carriers={carriers} roleId={roleId} onDone={onDone} />

      {task.status === 'open' && CLOSING_ROLES.includes(roleId) && !takenByOther && (
        <CloseTaskForm task={task} roleId={roleId} onDone={onDone} />
      )}
      {task.status === 'needs_review' && STAFF_ROLES.includes(roleId) && (
        <ReviewButtons task={task} roleId={roleId} onDone={onDone} />
      )}
    </article>
  );
}

function taskTone(task, overdue) {
  if (task.status === 'done') return 'green';
  if (task.status === 'needs_review') return 'amber';
  return overdue ? 'red' : 'blue';
}

function TaskRow({ task, site, selected, onToggle, children }) {
  const { lang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const deadline = describeTaskDeadline(task, undefined, lang);
  return (
    <li className="flex items-stretch border-b border-city-border last:border-b-0">
      {onToggle && (
        <label className="flex shrink-0 items-center pl-4">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(task.id)}
            className="h-5 w-5"
          />
          <span className="sr-only">{t('task.select')}</span>
        </label>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left hover:bg-city-surface2"
      >
        <span className="w-16 shrink-0 text-[13px] font-semibold text-city-text">
          {site?.code ?? '—'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] text-city-text">{site?.address ?? '—'}</span>
          <span
            className={`block truncate text-[13px] ${deadline.overdue ? 'text-rose-700' : 'text-city-muted'}`}
          >
            {task.status === 'done'
              ? formatDateTime(task.closed_at ?? task.created_at)
              : deadline.text}
          </span>
        </span>
        <Pill tone={taskTone(task, deadline.overdue)}>
          {(lang === 'kk' ? TASK_STATUS_LABELS_KK : TASK_STATUS_LABELS)[task.status]}
        </Pill>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-city-subtle" />
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={site?.address ?? '—'}
        subtitle={site?.code}
      >
        {children}
      </Drawer>
    </li>
  );
}

const TASK_FILTERS = [
  {
    id: 'mine',
    labelKey: 'tasks.mine',
    roles: ['carrier'],
    match: (task, myId) =>
      task.status !== 'done' && (!task.assignee_id || task.assignee_id === myId),
  },
  {
    id: 'unassigned',
    labelKey: 'tasks.unassigned',
    roles: STAFF_ROLES,
    match: (task) => task.status !== 'done' && !task.assignee_id,
  },
  { id: 'active', labelKey: 'tasks.active', match: (task) => task.status !== 'done' },
  {
    id: 'overdue',
    labelKey: 'tasks.overdue',
    match: (task) => describeTaskDeadline(task).overdue,
  },
  { id: 'review', labelKey: 'tasks.review', match: (task) => task.status === 'needs_review' },
  { id: 'done', labelKey: 'tasks.closed', match: (task) => task.status === 'done' },
];

function TasksScreen({ direction, data, roleId, refresh, active, navKey }) {
  const { t } = useI18n();
  const { user } = useCityEye();
  const myId = user && !user.demo ? user.id : null;
  const [filterId, setFilterId] = useState(roleId === 'carrier' ? 'mine' : 'active');
  const filters = TASK_FILTERS.filter((item) => !item.roles || item.roles.includes(roleId));
  const carriersFetcher = useCallback(
    () => getDirectionCarriers(direction.slug, roleId),
    [direction.slug, roleId],
  );
  const carriers = useCachedQuery(`carriers:${direction.slug}`, carriersFetcher).data ?? [];
  const isStaff = STAFF_ROLES.includes(roleId);
  const extensionsFetcher = useCallback(
    () => (STAFF_ROLES.includes(roleId) ? getDirectionExtensions(direction.slug, roleId) : []),
    [direction.slug, roleId],
  );
  const extensionsQuery = useCachedQuery(
    `extensions:${direction.slug}:${roleId}`,
    extensionsFetcher,
  );
  const extensionsByTask = useMemo(
    () => new Map((extensionsQuery.data ?? []).map((item) => [item.task_id, item])),
    [extensionsQuery.data],
  );
  async function afterExtension() {
    await Promise.all([refresh(), extensionsQuery.refresh()]);
  }
  const [queueMode, setQueueMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkAssignee, setBulkAssignee] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState(null);

  function toggleSelected(taskId) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  async function assignSelected() {
    setBulkBusy(true);
    setBulkError(null);
    try {
      for (const taskId of selectedIds) {
        await assignWasteTask(taskId, bulkAssignee || null, roleId);
      }
      setSelectedIds(new Set());
      await refresh();
    } catch (assignError) {
      setBulkError(assignError.message || t('task.assignFailed'));
    } finally {
      setBulkBusy(false);
    }
  }
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!active) return;
    const wanted = new URLSearchParams(window.location.search).get('filter');
    if (!TASK_FILTERS.some((item) => item.id === wanted)) return;
    // The address is the outside system here: a link asked for this list.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFilterId(wanted);
  }, [active, navKey]);

  const sitesById = useMemo(() => new Map(data.sites.map((site) => [site.id, site])), [data.sites]);
  const filter = TASK_FILTERS.find((item) => item.id === filterId);
  const sitesForRoute = () =>
    orderRoute(
      sortTasksForWork(data.tasks.filter((task) => TASK_FILTERS[0].match(task, myId)))
        .map((task) => sitesById.get(task.site_id))
        .filter(Boolean),
    );
  const tasks = sortTasksForWork(data.tasks.filter((task) => filter.match(task, myId))).filter(
    (task) => matchesSiteSearch(sitesById.get(task.site_id), query),
  );

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 p-4 lg:px-8 lg:py-6">
      <PageHeader title={t('tasks.title')}>
        <Tabs
          label={t('tasks.filter')}
          value={filterId}
          onChange={setFilterId}
          items={filters.map((item) => ({
            id: item.id,
            label: t(item.labelKey),
            count: data.tasks.filter((task) => item.match(task, myId)).length,
            urgent: item.id === 'overdue',
          }))}
        />
        <label className="relative block max-w-[420px]">
          <span className="sr-only">{t('tasks.search')}</span>
          <Search
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-city-subtle"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('common.searchPlaceholder')}
            className={`${FIELD} !mt-0 pl-9`}
          />
        </label>
      </PageHeader>
      {roleId === 'carrier' && <TelegramLinkCard />}
      {roleId === 'carrier' && (
        <a
          href={buildDayRouteUrl(sitesForRoute())}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-12 items-center justify-center rounded-lg bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700"
        >
          {t('tasks.dayRoute', { n: sitesForRoute().length })}
        </a>
      )}

      {isStaff && filterId === 'review' && tasks.length > 0 && (
        <button
          type="button"
          onClick={() => setQueueMode((value) => !value)}
          className="min-h-12 rounded-lg border border-city-border bg-white px-4 text-[14px] font-semibold text-city-text"
        >
          {queueMode ? t('tasks.queueExit') : t('tasks.queueStart', { n: tasks.length })}
        </button>
      )}

      {isStaff && selectedIds.size > 0 && (
        <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-gov-200 bg-gov-50 p-3 text-[13px]">
          <span className="font-semibold text-city-text">
            {t('tasks.selected', { n: selectedIds.size })}
          </span>
          <select
            aria-label={t('task.assigneeLabel')}
            value={bulkAssignee}
            onChange={(event) => setBulkAssignee(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-city-border bg-white p-2 text-[14px]"
          >
            <option value="">{t('task.noAssignee')}</option>
            {carriers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name ?? t('task.carrierNoName')}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={assignSelected}
            className="min-h-11 rounded-lg bg-gov-600 px-4 font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
          >
            {t('tasks.assignSelected')}
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="min-h-11 px-2 text-city-muted underline"
          >
            {t('tasks.clearSelection')}
          </button>
          {bulkError && <p className="w-full text-rose-700">{bulkError}</p>}
        </div>
      )}

      {queueMode && filterId === 'review' && tasks.length > 0 && (
        <p className="text-[13px] text-city-muted">{t('tasks.queueLeft', { n: tasks.length })}</p>
      )}

      {tasks.length === 0 ? (
        <p className="text-[14px] text-city-muted">{t('tasks.none')}</p>
      ) : (
        <>
          {queueMode && filterId === 'review' ? (
            <TaskCard
              direction={direction}
              carriers={carriers}
              myId={myId}
              task={tasks[0]}
              site={sitesById.get(tasks[0].site_id)}
              roleId={roleId}
              onDone={refresh}
              extension={extensionsByTask.get(tasks[0].id)}
              onExtensionDone={afterExtension}
            />
          ) : (
            <ul className="overflow-hidden rounded-lg border border-city-border bg-white">
              {tasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  site={sitesById.get(task.site_id)}
                  selected={selectedIds.has(task.id)}
                  onToggle={isStaff && task.status !== 'done' ? toggleSelected : undefined}
                >
                  <TaskCard
                    bare
                    direction={direction}
                    carriers={carriers}
                    myId={myId}
                    task={task}
                    site={sitesById.get(task.site_id)}
                    roleId={roleId}
                    onDone={refresh}
                    extension={extensionsByTask.get(task.id)}
                    onExtensionDone={afterExtension}
                  />
                </TaskRow>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function LogScreen({ data }) {
  const { lang, t } = useI18n();
  const ruleLabels = lang === 'kk' ? RULE_LABELS_KK : RULE_LABELS;
  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-3 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('log.title')}
      </h1>
      {data.log.length === 0 ? (
        <p className="text-[14px] text-city-muted">{t('log.none')}</p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-city-border bg-white">
          {data.log.map((entry) => (
            <li key={entry.id} className="border-t border-city-border px-4 py-3 first:border-t-0">
              <div className="text-[14px] text-city-text">{entry.summary}</div>
              <div className="mt-0.5 text-[12px] text-city-muted">
                {formatDateTime(entry.created_at)} ·{' '}
                {entry.is_automatic ? t('log.auto') : t('log.staff')} ·{' '}
                {t('log.rule', { rule: ruleLabels[entry.rule] ?? entry.rule })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SettingsScreen({ direction, data, roleId, refresh }) {
  const { t } = useI18n();
  const directionModule = getDirectionModule(direction.module);
  const { ruleSettings, telegramInvites } = directionModule;
  // Whoever may open settings may change them (direction_assert_can_configure).
  const canEdit = canSeeScreen(
    directionModule.screens.find((screen) => screen.id === 'settings'),
    roleId,
  );

  return (
    <div className="mx-auto flex w-full max-w-[1600px] lg:px-8 flex-col gap-4 p-4">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-city-text sm:text-[30px]">
        {t('common.settings')}
      </h1>
      <RuleSettingsForm
        direction={direction}
        fields={ruleSettings}
        settings={data.settings}
        roleId={roleId}
        onSaved={refresh}
      />
      <EscalationSettings direction={direction} roleId={roleId} canEdit={canEdit} />
      <TelegramPanel direction={direction} purposes={telegramInvites} roleId={roleId} />
      {roleId === 'akimat' && <MembersPanel direction={direction} />}
    </div>
  );
}

/** The situation center with the cabinet's own map: every site in its current state. */
function SituationTab({ direction, data, roleId, refresh, active }) {
  const { t, localized } = useI18n();
  return (
    <SituationScreen
      kind="waste"
      direction={direction}
      roleId={roleId}
      active={active}
      onRefreshed={refresh}
      map={
        <>
          <SiteMap
            center={[direction.map_lat, direction.map_lng]}
            zoom={direction.map_zoom}
            sites={data.sites}
            settings={data.settings}
          />
          <MapLegend storageKey="waste-legend">
            {[
              ...Object.entries(SITE_STATUSES).map(([id, meta]) => ({
                id,
                color: meta.color,
                label: localized(meta),
              })),
              { id: 'stale', color: '#94a3b8', label: t('waste.noFresh') },
            ].map((entry) => (
              <li key={entry.id} className="flex min-h-6 items-center gap-1.5 px-1.5">
                <StatusDot color={entry.color} />
                {entry.label}
              </li>
            ))}
          </MapLegend>
        </>
      }
    />
  );
}

const SCREENS = {
  today: WasteToday,
  map: MapScreen,
  sites: SitesScreen,
  tasks: TasksScreen,
  log: LogScreen,
  settings: SettingsScreen,
  summary: SummaryScreen,
  situation: SituationTab,
};

export default function WasteWorkspace({ direction, screenId, roleId, navKey }) {
  const { data, loading, error, refresh } = useWasteWorkspace(direction.slug, roleId);
  const { t } = useI18n();

  if (loading) {
    return <div className="flex-1 animate-pulse bg-city-surface2" aria-busy="true" />;
  }
  if (error || !data) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
        <p className="text-[14px] text-city-text">{t('common.dataFailed')}</p>
        <button
          type="button"
          onClick={refresh}
          className="min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px]"
        >
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return Object.entries(SCREENS).map(([id, Screen]) => (
    <KeepAlive key={id} active={id === screenId}>
      <Screen
        direction={direction}
        data={data}
        roleId={roleId}
        refresh={refresh}
        active={id === screenId}
        navKey={navKey}
      />
    </KeepAlive>
  ));
}
