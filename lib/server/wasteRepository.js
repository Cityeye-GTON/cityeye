import { createServiceSupabaseClient } from './supabaseServer.js';

const LOG_LIMIT = 200;
const TASK_LIMIT = 300;

const SITE_SELECT =
  'id,code,address,lat,lng,container_count,current_status,status_at,status_photo_url,is_demo';
const TASK_SELECT =
  'id,site_id,assignee_id,status,after_photo_at,before_photo_url,after_photo_url,report_count,due_at,escalated_at,photo_check,photo_check_note,review_note,created_at,closed_at,accepted_at,leader_note,leader_note_at';
const LOG_SELECT = 'id,created_at,is_automatic,rule,summary';

/**
 * Everything a waste workspace shows, staff notes included. The tables are
 * closed to the public, so callers must check the role first, or pick only
 * public fields.
 */
export async function readWasteWorkspace(slug) {
  const supabase = createServiceSupabaseClient();

  const { data: direction, error: directionError } = await supabase
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', 'waste_sites')
    .maybeSingle();
  if (directionError) throw new Error(directionError.message);
  if (!direction) return null;

  const [sitesResult, tasksResult, logResult] = await Promise.all([
    supabase
      .from('waste_sites')
      .select(SITE_SELECT)
      .eq('direction_id', direction.id)
      .eq('is_active', true)
      .order('code', { ascending: true }),
    supabase
      .from('waste_tasks')
      .select(`${TASK_SELECT},waste_sites!inner(direction_id,is_active)`)
      .eq('waste_sites.direction_id', direction.id)
      .eq('waste_sites.is_active', true)
      .order('created_at', { ascending: false })
      .limit(TASK_LIMIT),
    supabase
      .from('automation_log')
      .select(LOG_SELECT)
      .eq('direction_id', direction.id)
      .order('created_at', { ascending: false })
      .limit(LOG_LIMIT),
  ]);
  const failed = sitesResult.error ?? tasksResult.error ?? logResult.error;
  if (failed) throw new Error(failed.message);

  const sites = sitesResult.data;
  const log = logResult.data;
  const tasks = (tasksResult.data ?? []).map(({ waste_sites: _site, ...task }) => task);

  return {
    settings: direction.settings ?? {},
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME ?? null,
    sites: sites ?? [],
    tasks,
    log: log ?? [],
  };
}

const PAGE_SIZE = 1000;

/** Read every matching row: the API returns at most a page at a time. */
async function readAllRows(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

/**
 * What the residents' site shows of a waste territory: the active sites, and
 * the tasks that are still open or were closed in the last `closedDays` days.
 * Chosen by date, not by a count, so the 30-day numbers never lose a task.
 * The staff workspace (readWasteWorkspace) keeps its own view.
 */
export async function readWastePublicData(slug, closedDays, now = Date.now()) {
  const supabase = createServiceSupabaseClient();

  const { data: direction, error } = await supabase
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', 'waste_sites')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!direction) return null;

  const since = new Date(now - closedDays * 86_400_000).toISOString();
  const [sites, tasks] = await Promise.all([
    readAllRows(() =>
      supabase
        .from('waste_sites')
        .select(SITE_SELECT)
        .eq('direction_id', direction.id)
        .eq('is_active', true)
        .order('code', { ascending: true }),
    ),
    readAllRows(() =>
      supabase
        .from('waste_tasks')
        .select(`${TASK_SELECT},waste_sites!inner(direction_id,is_active)`)
        .eq('waste_sites.direction_id', direction.id)
        .eq('waste_sites.is_active', true)
        .or(`status.neq.done,closed_at.is.null,closed_at.gte."${since}"`)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true }),
    ),
  ]);

  return {
    settings: direction.settings ?? {},
    sites,
    tasks: tasks.map(({ waste_sites: _site, ...task }) => task),
  };
}

/** Raw rows behind the housing department's summary for the last `days` days. */
export async function readWasteSummaryRows(slug, days, now = Date.now()) {
  const supabase = createServiceSupabaseClient();

  const { data: direction, error } = await supabase
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', 'waste_sites')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!direction) return null;

  const since = new Date(now - days * 86_400_000).toISOString();

  const sites = await readAllRows(() =>
    supabase
      .from('waste_sites')
      .select('id,code,address,status_at')
      .eq('direction_id', direction.id)
      .eq('is_active', true)
      .order('code', { ascending: true }),
  );

  const tasks = await readAllRows(() =>
    supabase
      .from('waste_tasks')
      .select('id,site_id,status,created_at,due_at,after_photo_at,waste_sites!inner(direction_id)')
      .eq('waste_sites.direction_id', direction.id)
      .gte('created_at', since)
      .order('created_at', { ascending: true }),
  );
  const reports = await readAllRows(() =>
    supabase
      .from('waste_status_reports')
      .select('id,site_id,status,created_at,waste_sites!inner(direction_id)')
      .eq('waste_sites.direction_id', direction.id)
      .gte('created_at', since)
      .order('created_at', { ascending: true }),
  );

  return { settings: direction.settings ?? {}, sites, tasks, reports };
}
