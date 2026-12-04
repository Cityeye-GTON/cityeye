import { computeVoiceSituation, computeWasteSituation } from './situation.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

/** Who may open the situation center: the leadership of the direction. */
export const SITUATION_ROLES = ['leader', 'akimat'];

export const canSeeSituation = (role) => SITUATION_ROLES.includes(role);

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 60;
const PAGE_SIZE = 1000;
const EVENTS_LIMIT = 20;
const SITE_BATCH = 100;

/** Every matching row: the API returns at most a page at a time. */
async function readAll(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

async function readDirection(supabase, slug, module) {
  const { data, error } = await supabase
    .from('directions')
    // settings: the stale-status limit, the same one the cabinet map uses.
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', module)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Journal lines about the cabinet itself, not about the territory: they would
 * fill the feed with "сводка отправлена" and "состав изменён".
 */
export const HOUSEKEEPING_RULES = [
  'daily_digest',
  'member_changed',
  'settings_changed',
  'routing_rule_changed',
  'service_saved',
  'topic_saved',
  'telegram_connected',
  // One per appeal from the bot, and a technical retry note: noise for leadership.
  'ai_topic_suggested',
  'topic_auto_confirm_failed',
];

// Only the time, the rule and the overdue level name (a job title from the
// settings): the text of a journal line and the rest of `details` are never read.
export async function readEvents(supabase, directionId) {
  const { data, error } = await supabase
    .from('automation_log')
    .select('created_at,rule,level_name:details->>level_name')
    .eq('direction_id', directionId)
    .not('rule', 'in', `(${HOUSEKEEPING_RULES.join(',')})`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(EVENTS_LIMIT);
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Paged like the other reads, so a long directory is never cut at one page.
const readDirectory = (supabase, table, directionId) =>
  readAll(() =>
    supabase
      .from(table)
      .select('id,name')
      .eq('direction_id', directionId)
      .order('id', { ascending: true }),
  );

const stripDemo = ({ is_demo: _demo, ...row }) => row;

/**
 * Demo rows are included, as on the cabinet map (readVoiceOverview and
 * readWasteWorkspace read them without a filter); the answer says so.
 */
const finish = (figures, rows, now) => ({
  ...figures,
  updated_at: new Date(now).toISOString(),
  is_demo_included: rows.some((row) => row.is_demo === true),
});

/**
 * Open problems are always read, whatever their age: they define "open" and
 * "overdue". Only closed ones and appeals are limited to the last 60 days.
 */
export async function readVoiceSituation(slug, now = Date.now()) {
  const supabase = createServiceSupabaseClient();
  const direction = await readDirection(supabase, slug, 'district_voice');
  if (!direction) return null;
  const since = new Date(now - WINDOW_DAYS * DAY_MS).toISOString();

  const [problems, appeals, services, districts, topics, events] = await Promise.all([
    readAll(() =>
      supabase
        .from('voice_problems')
        .select(
          'id,status,due_at,resolved_at,created_at,appeal_count,service_id,district_id,topic_id,is_demo',
        )
        .eq('direction_id', direction.id)
        .or(`status.eq.open,created_at.gte."${since}",resolved_at.gte."${since}"`)
        .order('id', { ascending: true }),
    ),
    readAll(() =>
      supabase
        .from('voice_appeals')
        .select('created_at,district_id,is_demo')
        .eq('direction_id', direction.id)
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }),
    ),
    readDirectory(supabase, 'voice_services', direction.id),
    readDirectory(supabase, 'voice_districts', direction.id),
    readDirectory(supabase, 'voice_topics', direction.id),
    readEvents(supabase, direction.id),
  ]);

  const figures = computeVoiceSituation(
    {
      problems: problems.map(stripDemo),
      appeals: appeals.map(stripDemo),
      services,
      districts,
      topics,
      events,
    },
    { now },
  );
  return finish(figures, [...problems, ...appeals], now);
}

/** Open and needs-review tasks are always read; done ones only from the last 60 days. */
export async function readWasteSituation(slug, now = Date.now()) {
  const supabase = createServiceSupabaseClient();
  const direction = await readDirection(supabase, slug, 'waste_sites');
  if (!direction) return null;
  const since = new Date(now - WINDOW_DAYS * DAY_MS).toISOString();

  const [sites, tasks, events] = await Promise.all([
    readAll(() =>
      supabase
        .from('waste_sites')
        .select('id,code,address,is_active,current_status,status_at,is_demo')
        .eq('direction_id', direction.id)
        .eq('is_active', true)
        .order('code', { ascending: true })
        .order('id', { ascending: true }),
    ),
    readAll(() =>
      supabase
        .from('waste_tasks')
        .select(
          'id,site_id,status,due_at,created_at,closed_at,waste_sites!inner(direction_id,is_active)',
        )
        .eq('waste_sites.direction_id', direction.id)
        .eq('waste_sites.is_active', true)
        .or(`status.neq.done,closed_at.is.null,closed_at.gte."${since}"`)
        .order('id', { ascending: true }),
    ),
    readEvents(supabase, direction.id),
  ]);

  const siteIds = sites.map((site) => site.id);
  const reports = [];
  // Reports have no direction column: read them for this direction's sites in batches.
  for (let i = 0; i < siteIds.length; i += SITE_BATCH) {
    reports.push(
      ...(await readAll(() =>
        supabase
          .from('waste_status_reports')
          .select('site_id,status,created_at')
          .in('site_id', siteIds.slice(i, i + SITE_BATCH))
          .gte('created_at', since)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
      )),
    );
  }

  const figures = computeWasteSituation(
    {
      sites: sites.map(stripDemo),
      tasks: tasks.map(({ waste_sites: _site, ...task }) => task),
      reports,
      events,
      settings: direction.settings,
    },
    { now },
  );
  return finish(figures, sites, now);
}
