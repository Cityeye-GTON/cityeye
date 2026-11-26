import { readVoiceOverview } from './voiceRepository.js';
import { readWastePublicData } from './wasteRepository.js';
import { createServiceSupabaseClient } from './supabaseServer.js';
import { isStatusStale } from '../waste/rules.js';

/**
 * The residents' site is the original CityEye: its map and feed read
 * "reports". Here the pilots' own data is turned into that shape, so the
 * residents see exactly what staff work on:
 *   - «Голос района»: each systemic problem is one report;
 *   - waste sites: each task is one report, with photos before and after.
 * Nothing personal leaves here: no appeal texts, no names.
 */

const VOICE_DAYS = 90;
// Only photos from this project's public storage reach the residents' site.
const PUBLIC_PHOTO_URL =
  /^https:\/\/dvwfjpqbnusjegwtpyau\.supabase\.co\/storage\/v1\/object\/public\/reports-images\/[A-Za-z0-9._-]+$/;
const SOON_MS = 2 * 86_400_000;

/** «Срок истекает»: open, and less than two days left. */
function dueSoon(open, dueAt, now = Date.now()) {
  const due = Date.parse(dueAt);
  return open && Number.isFinite(due) && due >= now && due - now <= SOON_MS;
}
// Waste tasks for the public: every open one and those closed in the last 60
// days, the two 30-day periods the numbers compare. Chosen by date, not by count.
const WASTE_CLOSED_DAYS = 60;

/** Topics are matched to the old site's categories by their Russian name. */
const TOPIC_CATEGORIES = [
  ['дорог', 'road'],
  ['тротуар', 'road'],
  ['освещ', 'lighting'],
  ['мусор', 'waste'],
  ['благоустр', 'waste'],
  ['вод', 'utilities'],
  ['канализ', 'utilities'],
  ['отоплен', 'utilities'],
  ['озелен', 'greenery'],
  ['парков', 'parking'],
  ['вандал', 'vandal'],
];

export function topicCategory(name) {
  const lower = String(name ?? '').toLowerCase();
  return TOPIC_CATEGORIES.find(([part]) => lower.includes(part))?.[1] ?? 'other';
}

function voiceStatus(problem) {
  if (problem.status === 'resolved') return 'resolved';
  if (problem.in_progress_at) return 'in_progress';
  return 'new';
}

async function readDirection(slug) {
  const supabase = createServiceSupabaseClient();
  const { data, error } = await supabase
    .from('directions')
    .select('slug,module,name,region')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function voiceReports(direction) {
  const overview = await readVoiceOverview(direction.slug, VOICE_DAYS, Date.now(), { lean: true });
  if (!overview) return [];
  const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
  const topics = byId(overview.topics);
  const services = byId(overview.services);
  const districts = byId(overview.districts);
  return overview.problems
    .filter((problem) => Number.isFinite(problem.lat) && Number.isFinite(problem.lng))
    .map((problem) =>
      voiceReportItem(problem, {
        topic: topics.get(problem.topic_id)?.name,
        service: services.get(problem.service_id)?.name,
        district: districts.get(problem.district_id)?.name,
      }),
    );
}

/**
 * One systemic problem as a public report. Pure. Of the staff's text only the
 * official resolution note is published; progress notes stay internal.
 */
export function voiceReportItem(problem, names = {}) {
  const topic = names.topic ?? 'Проблема';
  const service = names.service ?? null;
  const district = names.district ?? null;
  return {
    id: `voice-${problem.id}`,
    // The problem's own uuid: what «Поддержать» sends.
    problem_id: problem.id,
    support_count: problem.support_count ?? 0,
    source: 'district_voice',
    lat: problem.lat,
    lng: problem.lng,
    status: voiceStatus(problem),
    category: topicCategory(topic),
    type: topic,
    detected_issue_title: topic,
    title: topic,
    description: [
      `Обращений жителей: ${problem.appeal_count}.`,
      service ? `Ответственный: ${service}.` : null,
      // Only the official resolution note is written for residents. Staff
      // progress notes (voice_problem_updates) stay internal.
      problem.status === 'resolved' ? problem.resolution_note : null,
    ]
      .filter(Boolean)
      .join(' '),
    address: district,
    district,
    // The photo «после» staff attached when resolving, as waste tasks have.
    completion_image_url:
      problem.status === 'resolved' && PUBLIC_PHOTO_URL.test(problem.after_photo_url ?? '')
        ? problem.after_photo_url
        : null,
    assigned_org_name: service,
    severity: problem.overdue ? 'high' : 'medium',
    priority_score: problem.overdue ? 80 : 50,
    responsible_role: 'government',
    // Who reported it, as the old feed names the source.
    user_name: `Жители, обращений: ${problem.appeal_count}`,
    appeal_count: problem.appeal_count,
    due_at: problem.due_at,
    overdue: problem.overdue,
    due_soon: dueSoon(problem.status === 'open', problem.due_at),
    created_at: problem.created_at,
    closed_at: problem.resolved_at ?? null,
    district_id: problem.district_id ?? null,
    updated_at: problem.resolved_at ?? problem.in_progress_at ?? problem.created_at,
    is_demo: problem.is_demo,
  };
}

/** Every active site with its state, for the «Площадки» layer of the map. */
function publicSites(data, now = Date.now()) {
  return data.sites
    .filter((site) => Number.isFinite(site.lat) && Number.isFinite(site.lng))
    .map((site) => ({
      id: `site-${site.id}`,
      code: site.code,
      address: site.address,
      lat: site.lat,
      lng: site.lng,
      site_status: site.current_status ?? null,
      status_at: site.status_at ?? null,
      stale: isStatusStale(site, data.settings, now),
      is_demo: site.is_demo === true,
    }));
}

/** One waste task, at its site, as a public report. Pure. */
export function wasteReportItem(task, site, now = Date.now()) {
  const done = task.status === 'done';
  return {
    id: `waste-${task.id}`,
    source: 'waste_sites',
    lat: site.lat,
    lng: site.lng,
    status: done ? 'resolved' : task.status === 'needs_review' ? 'verified' : 'in_progress',
    category: 'waste',
    type: 'Мусор',
    detected_issue_title: `Площадка ${site.code}: переполнена`,
    title: `Площадка ${site.code}`,
    description: done
      ? 'Вывезено, фото после уборки загружено.'
      : `Ждёт вывоза. Сообщений: ${task.report_count ?? 1}.`,
    address: site.address,
    image_url: task.before_photo_url ?? null,
    completion_image_url: task.after_photo_url ?? null,
    severity: task.escalated_at && !done ? 'high' : 'medium',
    priority_score: task.escalated_at && !done ? 80 : 50,
    responsible_role: 'business',
    user_name: `Жители, сообщений: ${task.report_count ?? 1}`,
    due_at: task.due_at,
    overdue: !done && Date.parse(task.due_at) < now,
    due_soon: dueSoon(!done, task.due_at, now),
    // Who does the work, without naming a company on a public page.
    assigned_org_name: 'Перевозчик',
    created_at: task.created_at,
    closed_at: task.closed_at ?? null,
    updated_at: task.closed_at ?? task.created_at,
    // A demo site's tasks are examples, as the site is.
    is_demo: site.is_demo === true,
  };
}

async function wasteReports(direction) {
  const data = await readWastePublicData(direction.slug, WASTE_CLOSED_DAYS);
  if (!data) return { items: [], sites: [] };
  const sites = new Map(data.sites.map((site) => [site.id, site]));
  const items = data.tasks
    .map((task) =>
      sites.has(task.site_id) ? wasteReportItem(task, sites.get(task.site_id)) : null,
    )
    .filter(Boolean);
  return { items, sites: publicSites(data) };
}

// How close the map comes to a place: a city at street level, a district seat a bit wider.
const CITY_ZOOM = 13;
const DISTRICT_ZOOM = 12;
const VILLAGE_ZOOM = 15;

// The residents' site asks for the same territory many times a minute (map,
// feed, numbers, several visitors). One read per minute is enough, so each
// answer is remembered for 60 s, but only as a finished plain value. No
// promise is shared between requests: on Cloudflare Workers a request's I/O
// belongs to that request, and a promise started by a request that was
// cancelled may never settle. A failed read is tried once more at once;
// failures and unknown territories (null) are never remembered. Callers only
// read the remembered values, never change them.
// Ticket status pages read their own endpoint and are not cached here.
const MEMO_MS = 60_000;
const RETRY_MS = 300;
const memo = new Map();
// Bumped by forget: a read that started before it must not store old data after it.
const generations = new Map();

/** Exported for tests; the routes use the read* functions below. */
export async function remember(key, load) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.value;
  const generation = generations.get(key) ?? 0;
  let value;
  try {
    value = await load();
  } catch {
    // A cold server or a dropped connection: one more try before the error.
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    value = await load();
  }
  if (value != null && (generations.get(key) ?? 0) === generation) {
    memo.set(key, { at: Date.now(), value });
  }
  return value;
}

function forget(key) {
  memo.delete(key);
  generations.set(key, (generations.get(key) ?? 0) + 1);
}

/**
 * After a resident's report: drop the territory's remembered reports, so the
 * map, the feed and the numbers (all read through readPublicReports) show it
 * at once on this instance. Other instances catch up within the minute.
 */
export function forgetPublicReports(slug) {
  forget(`reports:${slug}`);
}

/** For tests: forget everything remembered. */
export function clearPublicMemo() {
  for (const key of memo.keys()) forget(key);
  memo.clear();
}

/**
 * Every territory of the residents' site with the places a resident picks
 * from: for «Голос района», its towns and district seats; for the waste sites,
 * the settlement they stand in. The map opens on the first place.
 */
export function readPublicPlaces() {
  return remember('places', loadPublicPlaces);
}

async function loadPublicPlaces() {
  const supabase = createServiceSupabaseClient();
  const { data: directions, error } = await supabase
    .from('directions')
    .select('id,slug,module,region,map_lat,map_lng,map_zoom')
    .order('slug');
  if (error) throw new Error(error.message);
  // All territories at once; any failed read fails the whole answer, so a
  // half-empty list of places is never remembered.
  return Promise.all(
    (directions ?? []).map(async (direction) => ({
      slug: direction.slug,
      module: direction.module,
      region: direction.region,
      places: await placesOf(supabase, direction),
    })),
  );
}

async function placesOf(supabase, direction) {
  if (direction.module === 'district_voice') {
    const { data: districts, error } = await supabase
      .from('voice_districts')
      .select('id,name,name_kk,center_lat,center_lng,sort_order')
      .eq('direction_id', direction.id)
      .order('sort_order');
    if (error) throw new Error(error.message);
    return (districts ?? [])
      .filter((row) => Number.isFinite(row.center_lat) && Number.isFinite(row.center_lng))
      .map((row) => ({
        id: row.id,
        name: row.name.replace(/^город\s+/i, ''),
        name_kk: row.name_kk?.replace(/\s+қаласы$/i, '') ?? null,
        kind: /^город/i.test(row.name) ? 'city' : 'district',
        lat: row.center_lat,
        lng: row.center_lng,
        zoom: /^город/i.test(row.name) ? CITY_ZOOM : DISTRICT_ZOOM,
      }));
  }
  if (direction.module === 'waste_sites') {
    const { data: site, error } = await supabase
      .from('waste_sites')
      .select('address')
      .eq('direction_id', direction.id)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const settlement = site?.address?.split(',')[0]?.trim() || direction.region;
    return [
      {
        id: 'center',
        name: settlement,
        name_kk: null,
        kind: 'village',
        lat: direction.map_lat,
        lng: direction.map_lng,
        zoom: Math.max(direction.map_zoom ?? 0, VILLAGE_ZOOM),
      },
    ];
  }
  return [];
}

/** Reports for one territory of the residents' site, newest first. Remembered 60 s. */
export function readPublicReports(slug) {
  return remember(`reports:${slug}`, () => loadPublicReports(slug));
}

async function loadPublicReports(slug) {
  const direction = await readDirection(slug);
  if (!direction) return null;
  let items = [];
  let sites = [];
  if (direction.module === 'district_voice') items = await voiceReports(direction);
  if (direction.module === 'waste_sites') ({ items, sites } = await wasteReports(direction));
  items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  // `sites` only for waste: the map's «Площадки» layer; the feed and the stats read `items`.
  return { territory: direction.slug, module: direction.module, items, sites };
}

/**
 * The rules a resident may read on «О проекте», as the staff set them:
 * «Голос района» — each topic's deadline (its service's days) and the
 * systemic-problem rule; waste — the carrier's hours to clear a site.
 * The same fallbacks as the database functions that apply them.
 */
export async function readPublicRules() {
  const supabase = createServiceSupabaseClient();
  const { data: directions, error } = await supabase
    .from('directions')
    .select('id,slug,module,region,settings')
    .order('slug');
  if (error) throw new Error(error.message);

  // All territories at once, as the places; any failed read fails the answer.
  const territories = await Promise.all(
    (directions ?? []).map((direction) => rulesOf(supabase, direction)),
  );
  return territories.filter(Boolean);
}

async function rulesOf(supabase, direction) {
  const settings = direction.settings ?? {};
  const base = { slug: direction.slug, module: direction.module, region: direction.region };
  if (direction.module === 'district_voice') {
    const [{ data: topics, error: topicsError }, { data: services, error: servicesError }] =
      await Promise.all([
        supabase
          .from('voice_topics')
          .select('name,service_id,sort_order,is_active')
          .eq('direction_id', direction.id)
          .order('sort_order'),
        supabase.from('voice_services').select('id,deadline_days').eq('direction_id', direction.id),
      ]);
    if (topicsError) throw new Error(topicsError.message);
    if (servicesError) throw new Error(servicesError.message);
    const days = new Map((services ?? []).map((row) => [row.id, row.deadline_days]));
    return {
      ...base,
      topics: (topics ?? [])
        .filter((topic) => topic.is_active !== false && days.has(topic.service_id))
        .map((topic) => ({ topic: topic.name, days: days.get(topic.service_id) })),
      systemic: {
        min_reports: Number(settings.systemic_min_reports) || 5,
        radius_m: Number(settings.systemic_radius_m) || 300,
        window_days: Number(settings.systemic_window_days) || 30,
      },
    };
  }
  if (direction.module === 'waste_sites') {
    return { ...base, deadline_hours: Number(settings.carrier_deadline_hours) || 24 };
  }
  return null;
}
