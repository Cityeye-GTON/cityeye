import { createServerSupabaseClient, createServiceSupabaseClient } from './supabaseServer.js';

async function countOverdueTasks(directionId, nowIso) {
  const { count, error } = await createServiceSupabaseClient()
    .from('waste_tasks')
    .select('id,waste_sites!inner(direction_id)', { count: 'exact', head: true })
    .eq('waste_sites.direction_id', directionId)
    .neq('status', 'done')
    .lt('due_at', nowIso);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function countOverdueProblems(directionId, nowIso) {
  const { count, error } = await createServiceSupabaseClient()
    .from('voice_problems')
    .select('id', { count: 'exact', head: true })
    .eq('direction_id', directionId)
    .eq('status', 'open')
    .lt('due_at', nowIso);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

const OVERDUE_COUNTERS = {
  waste_sites: countOverdueTasks,
  district_voice: countOverdueProblems,
};

/** How many things in a direction are past their deadline. Null if there's no such direction. */
export async function readOverdueCount(slug) {
  const { data: direction, error } = await createServerSupabaseClient()
    .from('directions')
    .select('id,module')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const counter = direction && OVERDUE_COUNTERS[direction.module];
  return counter ? counter(direction.id, new Date().toISOString()) : null;
}
