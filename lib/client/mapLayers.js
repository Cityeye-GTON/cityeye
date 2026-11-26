/**
 * Layers of the residents' map. Pure: the page, the tests and any link share them.
 *
 * Two kinds of territory, each with its own layers:
 *   - «Голос района» (voice): problems in work, resolved in the last 30 days, heat;
 *   - waste sites (waste): sites with their state, open tasks with a deadline, heat.
 * A link `/map?layers=work,heat` sets the layers; otherwise the browser
 * remembers the last choice per kind.
 *
 * Waste data: every site is one dot in «Площадки» (its state: clean / full /
 * overflowing). Every open task is one dot in «Задания в работе» at its site.
 * A site with an open task is drawn once: as the task while that layer is on,
 * as the site otherwise; each layer counts the dots it draws. Done tasks are
 * not dots; they feed the heat map (each task began as an overflow).
 */
import { SITE_STATUSES } from '../waste/rules.js';

const PERIOD_MS = 30 * 86_400_000;
const STORAGE_PREFIX = 'cityeye_layers_';
const GREY = '#94a3b8';

const LAYERS = {
  voice: [
    { id: 'work', label: 'Проблемы в работе', defaultOn: true },
    { id: 'resolved', label: 'Решённые за 30 дней', defaultOn: false },
    { id: 'heat', label: 'Тепловая карта', defaultOn: false },
  ],
  waste: [
    { id: 'sites', label: 'Площадки', defaultOn: true },
    { id: 'tasks', label: 'Задания в работе', defaultOn: true },
    { id: 'heat', label: 'Тепловая карта', defaultOn: false },
  ],
};

export function layersFor(kind) {
  return LAYERS[kind] ?? LAYERS.voice;
}

/** voice or waste, the way the directions name their module. */
export function kindOf(territory) {
  if (territory?.module === 'waste_sites') return 'waste';
  if (territory?.module === 'district_voice') return 'voice';
  return String(territory?.slug ?? '').startsWith('waste-') ? 'waste' : 'voice';
}

function defaults(kind) {
  return new Set(
    layersFor(kind)
      .filter((layer) => layer.defaultOn)
      .map((layer) => layer.id),
  );
}

function known(kind, ids) {
  const valid = new Set(layersFor(kind).map((layer) => layer.id));
  return new Set(ids.map((id) => String(id).trim()).filter((id) => valid.has(id)));
}

function layersParam(search) {
  const params = new URLSearchParams(String(search ?? '').replace(/^\?/, ''));
  return params.has('layers') ? params.get('layers') : null;
}

/** Layers named in `?layers=`; unknown ids dropped; none left → the defaults. */
export function parseLayers(search, kind) {
  const chosen = known(kind, String(layersParam(search) ?? '').split(','));
  return chosen.size ? chosen : defaults(kind);
}

export function readStoredLayers(kind, storage) {
  try {
    const raw = storage?.getItem(`${STORAGE_PREFIX}${kind}`);
    if (!raw) return null;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return null;
    // Everything unchecked is a choice too.
    if (list.length === 0) return new Set();
    const chosen = known(kind, list);
    return chosen.size ? chosen : null;
  } catch {
    return null;
  }
}

export function storeLayers(kind, set, storage) {
  try {
    storage?.setItem(`${STORAGE_PREFIX}${kind}`, JSON.stringify([...set]));
  } catch {
    // Private mode or a full storage: the choice just isn't remembered.
  }
}

/** The link wins, then what this browser remembers, then the defaults. */
export function resolveLayers(search, kind, storage) {
  if (layersParam(search) !== null) return parseLayers(search, kind);
  return readStoredLayers(kind, storage) ?? defaults(kind);
}

function closedWithin(record, now) {
  const closed = Date.parse(record?.closed_at ?? '');
  return Number.isFinite(closed) && now - closed <= PERIOD_MS;
}

const isResolved = (record) => record?.status === 'resolved';

/**
 * What the residents' map and feed show at all: everything open, and what was
 * closed within the same 30 days. One rule, so the feed and the map agree.
 */
export function inPublicWindow(record, now = Date.now()) {
  return !isResolved(record) || closedWithin(record, now);
}

/** Which layer draws a record as a dot; null — not drawn. */
export function layerOf(record, kind, now = Date.now()) {
  if (!inPublicWindow(record, now)) return null;
  if (kind === 'waste') {
    if (record?.source === 'waste_site') return 'sites';
    // A resolved task is no dot: its site shows it (see the header comment).
    return isResolved(record) ? null : 'tasks';
  }
  if (record?.source === 'waste_site') return null;
  return isResolved(record) ? 'resolved' : 'work';
}

const spotOf = (record) => `${record.lat},${record.lng}`;

/**
 * Dots of each layer. With `layers` given and tasks on, a site with an open
 * task is drawn once — as the task, which has the deadline — so two dots never
 * sit on one spot (the map would merge them into a circle no click opens).
 */
export function splitByLayer(records, kind, now = Date.now(), layers = null) {
  const split = Object.fromEntries(layersFor(kind).map((layer) => [layer.id, []]));
  for (const record of records ?? []) {
    const layer = layerOf(record, kind, now);
    if (layer && split[layer]) split[layer].push(record);
  }
  if (kind === 'waste' && layers?.has('tasks')) {
    const taken = new Set(split.tasks.map(spotOf));
    split.sites = split.sites.filter((site) => !taken.has(spotOf(site)));
  }
  return split;
}

/**
 * Heat: for voice, open problems (more appeals — hotter) and a faint trace of
 * the ones resolved in 30 days; for waste, the overflows (tasks) of 30 days.
 */
export function heatPointsFor(records, kind, now = Date.now()) {
  const points = [];
  for (const record of records ?? []) {
    if (kind === 'waste') {
      if (record?.source === 'waste_site') continue;
      const created = Date.parse(record?.created_at ?? '');
      if (!Number.isFinite(created) || now - created > PERIOD_MS) continue;
      points.push({ id: record.id, lat: record.lat, lng: record.lng, weight: 1 });
      continue;
    }
    const layer = layerOf(record, kind, now);
    if (layer === 'work') {
      const weight = Math.min(1.8, 0.6 + (record.appeal_count ?? 1) * 0.15);
      points.push({ id: record.id, lat: record.lat, lng: record.lng, weight });
    } else if (layer === 'resolved') {
      points.push({ id: record.id, lat: record.lat, lng: record.lng, weight: 0.25 });
    }
  }
  return points;
}

/** Waste sites from /api/public/reports as map records with their state colour. */
export function siteRecords(sites) {
  return (sites ?? []).map((site) => {
    const status = SITE_STATUSES[site.site_status];
    return {
      ...site,
      source: 'waste_site',
      title: `Площадка ${site.code}`,
      detected_issue_title: `Площадка ${site.code}`,
      status_label: status?.label ?? 'Нет данных',
      // The last known state keeps its colour: residents see clean / full /
      // overflowing; an old check is said in the site's card.
      dot_color: status ? status.color : GREY,
    };
  });
}
