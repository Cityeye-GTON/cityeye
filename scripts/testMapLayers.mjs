#!/usr/bin/env node
/** Tests for the residents' map layers. Run: node scripts/testMapLayers.mjs */
import {
  heatPointsFor,
  kindOf,
  layerOf,
  layersFor,
  parseLayers,
  readStoredLayers,
  resolveLayers,
  siteRecords,
  splitByLayer,
  storeLayers,
} from '../lib/client/mapLayers.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}
const same = (set, ids) =>
  set instanceof Set && set.size === ids.length && ids.every((id) => set.has(id));

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    data,
  };
}

const DAY = 86_400_000;
const now = Date.parse('2026-11-24T12:00:00Z');
const ago = (days) => new Date(now - days * DAY).toISOString();

console.log('layersFor');
{
  const voice = layersFor('voice');
  assert(
    voice.map((l) => l.label).join('|') === 'Проблемы в работе|Решённые за 30 дней|Тепловая карта',
    'voice labels',
  );
  assert(
    voice.map((l) => `${l.id}:${l.defaultOn}`).join(',') === 'work:true,resolved:false,heat:false',
    'voice ids and defaults',
  );
  const waste = layersFor('waste');
  assert(
    waste.map((l) => l.label).join('|') === 'Площадки|Задания в работе|Тепловая карта',
    'waste labels',
  );
  assert(
    waste.map((l) => `${l.id}:${l.defaultOn}`).join(',') === 'sites:true,tasks:true,heat:false',
    'waste ids and defaults',
  );
  assert(
    layersFor('zzz')
      .map((l) => l.id)
      .join(',') === 'work,resolved,heat',
    'unknown kind → voice',
  );
}

console.log('kindOf');
{
  assert(
    kindOf({ module: 'district_voice', slug: 'voice-abai' }) === 'voice',
    'district_voice → voice',
  );
  assert(
    kindOf({ module: 'waste_sites', slug: 'waste-konaev' }) === 'waste',
    'waste_sites → waste',
  );
  assert(kindOf({ slug: 'waste-konaev' }) === 'waste', 'slug prefix waste- → waste');
  assert(kindOf(null) === 'voice', 'nothing → voice');
}

console.log('parseLayers');
{
  assert(
    same(parseLayers('?layers=work,heat', 'voice'), ['work', 'heat']),
    '?layers=work,heat → {work, heat}',
  );
  assert(same(parseLayers('?layers=zzz', 'voice'), ['work']), '?layers=zzz → default {work}');
  assert(same(parseLayers('?layers=sites', 'voice'), ['work']), '?layers=sites on voice → {work}');
  assert(same(parseLayers('?layers=heat', 'waste'), ['heat']), '?layers=heat on waste → {heat}');
  assert(same(parseLayers('?layers=', 'waste'), ['sites', 'tasks']), 'empty → waste default');
  assert(
    same(parseLayers('layers=resolved%2Cwork', 'voice'), ['resolved', 'work']),
    'no ? and encoded comma',
  );
  assert(
    same(parseLayers('?layers=heat,heat,%20work%20', 'voice'), ['heat', 'work']),
    'duplicates and spaces',
  );
}

console.log('stored layers');
{
  const storage = memoryStorage();
  assert(readStoredLayers('voice', storage) === null, 'nothing stored → null');
  storeLayers('voice', new Set(['resolved', 'heat']), storage);
  assert(storage.data.cityeye_layers_voice === '["resolved","heat"]', 'key cityeye_layers_voice');
  assert(same(readStoredLayers('voice', storage), ['resolved', 'heat']), 'read back');
  assert(readStoredLayers('waste', storage) === null, 'other kind not read');
  const foreign = memoryStorage({ cityeye_layers_voice: '["sites","tasks"]' });
  assert(readStoredLayers('voice', foreign) === null, 'stored ids of the other kind ignored');
  const mixed = memoryStorage({ cityeye_layers_waste: '["tasks","work"]' });
  assert(same(readStoredLayers('waste', mixed), ['tasks']), 'mixed: only own ids kept');
  assert(
    readStoredLayers('voice', memoryStorage({ cityeye_layers_voice: 'not json' })) === null,
    'broken value → null',
  );
  assert(readStoredLayers('voice', null) === null, 'no storage → null');
  const none = memoryStorage({ cityeye_layers_voice: '[]' });
  assert(same(readStoredLayers('voice', none), []), 'everything unchecked stays unchecked');
  assert(same(resolveLayers('', 'voice', none), []), 'resolve keeps an empty choice');
  const throwing = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  assert(readStoredLayers('voice', throwing) === null, 'storage error → null');
  storeLayers('voice', new Set(['work']), throwing);
  assert(true, 'storage error on write is swallowed');
}

console.log('resolveLayers');
{
  const storage = memoryStorage({ cityeye_layers_voice: '["resolved"]' });
  assert(same(resolveLayers('', 'voice', storage), ['resolved']), 'no ?layers → stored');
  assert(
    same(resolveLayers('?layers=heat', 'voice', storage), ['heat']),
    '?layers= overrides stored',
  );
  assert(
    same(resolveLayers('', 'waste', storage), ['sites', 'tasks']),
    'nothing stored for kind → default',
  );
}

console.log('layerOf');
{
  const open = { status: 'new', created_at: ago(3) };
  const work = { status: 'in_progress', created_at: ago(3) };
  const fresh = { status: 'resolved', created_at: ago(20), closed_at: ago(5) };
  const old = { status: 'resolved', created_at: ago(60), closed_at: ago(31) };
  const noDate = { status: 'resolved', created_at: ago(60), closed_at: null };
  assert(layerOf(open, 'voice', now) === 'work', 'open voice → work');
  assert(layerOf(work, 'voice', now) === 'work', 'in progress voice → work');
  assert(layerOf(fresh, 'voice', now) === 'resolved', 'resolved 5 days ago → resolved');
  assert(layerOf(old, 'voice', now) === null, 'resolved 31 days ago → null');
  assert(layerOf(noDate, 'voice', now) === null, 'resolved without a date → null');
  const task = { source: 'waste_sites', status: 'in_progress', due_at: ago(-1) };
  const review = { source: 'waste_sites', status: 'verified', due_at: ago(-1) };
  const done = { source: 'waste_sites', status: 'resolved', closed_at: ago(1) };
  const site = { source: 'waste_site', site_status: 'clean' };
  assert(layerOf(task, 'waste', now) === 'tasks', 'open task → tasks');
  assert(layerOf(review, 'waste', now) === 'tasks', 'task under review → tasks');
  assert(layerOf(done, 'waste', now) === null, 'done task → null');
  assert(layerOf(site, 'waste', now) === 'sites', 'site → sites');
  assert(layerOf(site, 'voice', now) === null, 'site on voice → null');
}

console.log('siteRecords');
{
  const sites = [
    {
      id: 'site-a',
      code: 'A1',
      address: 'ул. 1',
      lat: 43.8,
      lng: 77.0,
      site_status: 'clean',
      stale: false,
    },
    {
      id: 'site-b',
      code: 'B2',
      address: 'ул. 2',
      lat: 43.81,
      lng: 77.01,
      site_status: 'overflowing',
      stale: false,
    },
    {
      id: 'site-c',
      code: 'C3',
      address: 'ул. 3',
      lat: 43.82,
      lng: 77.02,
      site_status: 'full',
      stale: true,
    },
    {
      id: 'site-d',
      code: 'D4',
      address: 'ул. 4',
      lat: 43.83,
      lng: 77.03,
      site_status: null,
      stale: false,
    },
  ];
  const records = siteRecords(sites);
  assert(records.length === 4, 'one record per site');
  assert(
    records.every((r) => r.source === 'waste_site'),
    'records are sites',
  );
  assert(
    records[0].dot_color === '#16a34a' && records[1].dot_color === '#dc2626',
    'clean green, overflowing red',
  );
  assert(
    records[2].dot_color === '#d97706' && records[3].dot_color === '#94a3b8',
    'stale keeps its last known colour, unknown grey',
  );
  assert(
    records[1].title === 'Площадка B2' && records[1].status_label === 'Переполнена',
    'title and status label',
  );
  assert(siteRecords(undefined).length === 0, 'no sites → empty');
}

console.log('splitByLayer and heat');
{
  const voice = [
    { id: 1, status: 'new', lat: 1, lng: 1, created_at: ago(2), appeal_count: 3 },
    { id: 2, status: 'resolved', lat: 1, lng: 1, created_at: ago(9), closed_at: ago(4) },
    { id: 3, status: 'resolved', lat: 1, lng: 1, created_at: ago(90), closed_at: ago(45) },
  ];
  const split = splitByLayer(voice, 'voice', now);
  assert(split.work.length === 1 && split.resolved.length === 1, 'voice split');
  const heat = heatPointsFor(voice, 'voice', now);
  assert(heat.length === 2, 'voice heat: open and resolved within 30 days');
  assert(
    heat.find((p) => p.id === 2).weight < heat.find((p) => p.id === 1).weight,
    'resolved is fainter',
  );
  const waste = [
    { id: 't1', source: 'waste_sites', status: 'in_progress', lat: 1, lng: 1, created_at: ago(1) },
    {
      id: 't2',
      source: 'waste_sites',
      status: 'resolved',
      lat: 1,
      lng: 1,
      created_at: ago(10),
      closed_at: ago(9),
    },
    {
      id: 't3',
      source: 'waste_sites',
      status: 'resolved',
      lat: 1,
      lng: 1,
      created_at: ago(40),
      closed_at: ago(39),
    },
    { id: 's1', source: 'waste_site', site_status: 'overflowing', lat: 1, lng: 1 },
  ];
  const wsplit = splitByLayer(waste, 'waste', now);
  assert(wsplit.tasks.length === 1 && wsplit.sites.length === 1, 'waste split');
  const spot = [
    { id: 'ta', source: 'waste_sites', status: 'in_progress', lat: 5, lng: 6, created_at: ago(1) },
    { id: 'sa', source: 'waste_site', site_status: 'overflowing', lat: 5, lng: 6 },
    { id: 'sb', source: 'waste_site', site_status: 'clean', lat: 7, lng: 8 },
  ];
  const withTasks = splitByLayer(spot, 'waste', now, new Set(['sites', 'tasks']));
  assert(
    withTasks.sites.map((r) => r.id).join(',') === 'sb' && withTasks.tasks.length === 1,
    'tasks on: a site with an open task is drawn once, as the task',
  );
  const sitesOnly = splitByLayer(spot, 'waste', now, new Set(['sites']));
  assert(sitesOnly.sites.length === 2, 'tasks off: every site is drawn');
  const wheat = heatPointsFor(waste, 'waste', now);
  assert(
    wheat.map((p) => p.id).join(',') === 't1,t2',
    'waste heat: overflows (tasks) of the last 30 days',
  );
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
