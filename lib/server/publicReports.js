import { readVoiceOverview } from './voiceRepository.js';
import { readWasteWorkspace } from './wasteRepository.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

/**
 * The residents' site is the original CityEye: its map and feed read
 * "reports". Here the pilots' own data is turned into that shape, so the
 * residents see exactly what staff work on:
 *   - «Голос района»: each systemic problem is one report;
 *   - waste sites: each task is one report, with photos before and after.
 * Nothing personal leaves here: no appeal texts, no names.
 */

const VOICE_DAYS = 90;
const WASTE_TASK_LIMIT = 200;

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
  const overview = await readVoiceOverview(direction.slug, VOICE_DAYS);
  if (!overview) return [];
  const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
  const topics = byId(overview.topics);
  const services = byId(overview.services);
  const districts = byId(overview.districts);
  return overview.problems
    .filter((problem) => Number.isFinite(problem.lat) && Number.isFinite(problem.lng))
    .map((problem) => {
      const topic = topics.get(problem.topic_id)?.name ?? 'Проблема';
      const service = services.get(problem.service_id)?.name ?? null;
      const district = districts.get(problem.district_id)?.name ?? null;
      const latest = problem.updates?.[0]?.note ?? null;
      return {
        id: `voice-${problem.id}`,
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
          problem.status === 'resolved'
            ? problem.resolution_note
            : latest
              ? `Последнее: ${latest}`
              : null,
        ]
          .filter(Boolean)
          .join(' '),
        address: district,
        district,
        assigned_org_name: service,
        severity: problem.overdue ? 'high' : 'medium',
        priority_score: problem.overdue ? 80 : 50,
        responsible_role: 'government',
        appeal_count: problem.appeal_count,
        due_at: problem.due_at,
        overdue: problem.overdue,
        created_at: problem.created_at,
        updated_at: problem.resolved_at ?? problem.in_progress_at ?? problem.created_at,
        is_demo: problem.is_demo,
      };
    });
}

async function wasteReports(direction) {
  const data = await readWasteWorkspace(direction.slug);
  if (!data) return [];
  const sites = new Map(data.sites.map((site) => [site.id, site]));
  return data.tasks
    .slice()
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, WASTE_TASK_LIMIT)
    .map((task) => {
      const site = sites.get(task.site_id);
      if (!site) return null;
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
        // Who does the work, without naming a company on a public page.
        assigned_org_name: 'Перевозчик',
        created_at: task.created_at,
        updated_at: task.closed_at ?? task.created_at,
      };
    })
    .filter(Boolean);
}

/** Reports for one territory of the residents' site, newest first. */
export async function readPublicReports(slug) {
  const direction = await readDirection(slug);
  if (!direction) return null;
  const items =
    direction.module === 'district_voice'
      ? await voiceReports(direction)
      : direction.module === 'waste_sites'
        ? await wasteReports(direction)
        : [];
  items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { territory: direction.slug, module: direction.module, items };
}
