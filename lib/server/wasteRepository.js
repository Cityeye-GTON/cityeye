import { createServerSupabaseClient } from './supabaseServer.js';

const LOG_LIMIT = 200;
const TASK_LIMIT = 300;

const SITE_SELECT =
  'id,code,address,lat,lng,container_count,current_status,status_at,status_photo_url';
const TASK_SELECT =
  'id,site_id,status,before_photo_url,after_photo_url,report_count,due_at,escalated_at,photo_check,photo_check_note,review_note,created_at,closed_at';
const LOG_SELECT = 'id,created_at,is_automatic,rule,summary';

/** Everything a waste workspace shows. None of it is personal data. */
export async function readWasteWorkspace(slug) {
  const supabase = createServerSupabaseClient();

  const { data: direction, error: directionError } = await supabase
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', 'waste_sites')
    .maybeSingle();
  if (directionError) throw new Error(directionError.message);
  if (!direction) return null;

  const { data: sites, error: sitesError } = await supabase
    .from('waste_sites')
    .select(SITE_SELECT)
    .eq('direction_id', direction.id)
    .eq('is_active', true)
    .order('code', { ascending: true });
  if (sitesError) throw new Error(sitesError.message);

  const siteIds = (sites ?? []).map((site) => site.id);
  let tasks = [];
  if (siteIds.length > 0) {
    const { data, error } = await supabase
      .from('waste_tasks')
      .select(TASK_SELECT)
      .in('site_id', siteIds)
      .order('created_at', { ascending: false })
      .limit(TASK_LIMIT);
    if (error) throw new Error(error.message);
    tasks = data ?? [];
  }

  const { data: log, error: logError } = await supabase
    .from('automation_log')
    .select(LOG_SELECT)
    .eq('direction_id', direction.id)
    .order('created_at', { ascending: false })
    .limit(LOG_LIMIT);
  if (logError) throw new Error(logError.message);

  return {
    settings: direction.settings ?? {},
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME ?? null,
    sites: sites ?? [],
    tasks,
    log: log ?? [],
  };
}
