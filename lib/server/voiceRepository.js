import { buildPublicCells, buildVoiceAnalytics, publicProblemCenter } from '../voice/analytics.js';
import { withSignedPhotos } from './photos.js';
import { createServiceSupabaseClient } from './supabaseServer.js';
import { readSupportCounts } from './support.js';

const MS_PER_DAY = 86_400_000;
const PAGE_SIZE = 1000;
const STAFF_LIST_LIMIT = 200;

async function readAll(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

async function readDirectories(supabase, slug) {
  const { data: direction, error } = await supabase
    .from('directions')
    .select('id,settings')
    .eq('slug', slug)
    .eq('module', 'district_voice')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!direction) return null;

  const read = async (table, select, order) => {
    const { data, error: readError } = await supabase
      .from(table)
      .select(select)
      .eq('direction_id', direction.id)
      .order(order, { ascending: true });
    if (readError) throw new Error(readError.message);
    return data ?? [];
  };

  const [topics, services, districts] = await Promise.all([
    read('voice_topics', 'id,name,name_kk,service_id,is_active', 'sort_order'),
    read('voice_services', 'id,name,name_kk,deadline_days', 'name'),
    read('voice_districts', 'id,name,name_kk', 'sort_order'),
  ]);
  return { direction, topics, services, districts };
}

/**
 * Public view of the direction: aggregates and directories, no appeal content.
 * `lean`: only the problems with their updates (the residents' map and
 * numbers) — no appeals, analytics, ratings or log, which those never read.
 */
export async function readVoiceOverview(slug, days, now = Date.now(), { lean = false } = {}) {
  const supabase = createServiceSupabaseClient();
  const directories = await readDirectories(supabase, slug);
  if (!directories) return null;
  const { direction, topics, services, districts } = directories;

  const since = new Date(now - 2 * days * MS_PER_DAY).toISOString();
  const appealsRequest = lean
    ? Promise.resolve([])
    : readAll(() =>
        supabase
          .from('voice_appeals')
          .select('topic_id,district_id,lat,lng,created_at,is_demo')
          .eq('direction_id', direction.id)
          .gte('created_at', since)
          .order('created_at', { ascending: true }),
      );
  const problemsRequest = readAll(() =>
    supabase
      .from('voice_problems')
      .select(
        'id,topic_id,service_id,district_id,center_lat,center_lng,appeal_count,status,due_at,in_progress_at,escalated_at,resolved_at,resolution_note,after_photo_url,created_at,is_demo',
      )
      .eq('direction_id', direction.id)
      // A problem staff dismissed (spam, not a real problem) is not shown.
      .neq('status', 'dismissed')
      .order('created_at', { ascending: false }),
  );
  const logRequest = lean
    ? Promise.resolve({ data: [], error: null })
    : supabase
        .from('automation_log')
        .select('id,created_at,is_automatic,rule,summary')
        .eq('direction_id', direction.id)
        .order('created_at', { ascending: false })
        .limit(STAFF_LIST_LIMIT);

  const [appeals, problems, { data: log, error: logError }] = await Promise.all([
    appealsRequest,
    problemsRequest,
    logRequest,
  ]);
  if (logError) throw new Error(logError.message);

  const updatesByProblem = new Map();
  if (problems.length > 0) {
    const { data: updates, error: updatesError } = await supabase
      .from('voice_problem_updates')
      .select('id,problem_id,note,started,created_at')
      .in(
        'problem_id',
        problems.map((problem) => problem.id),
      )
      .order('created_at', { ascending: false })
      .limit(STAFF_LIST_LIMIT);
    if (updatesError) throw new Error(updatesError.message);
    for (const { problem_id: problemId, ...update } of updates ?? []) {
      updatesByProblem.set(problemId, [...(updatesByProblem.get(problemId) ?? []), update]);
    }
  }

  // Residents' support for each problem: one batched call, never one per problem.
  const supportByProblem = await readSupportCounts(
    supabase,
    problems.map((problem) => problem.id),
  );

  const ratingsByProblem = new Map();
  const resolvedIds = lean
    ? []
    : problems.filter((problem) => problem.status === 'resolved').map((p) => p.id);
  if (resolvedIds.length > 0) {
    const { data: ratings, error: ratingsError } = await supabase
      .from('voice_problem_ratings')
      .select('problem_id,solved')
      .in('problem_id', resolvedIds);
    if (ratingsError) throw new Error(ratingsError.message);
    for (const rating of ratings ?? []) {
      const row = ratingsByProblem.get(rating.problem_id) ?? { solved: 0, unsolved: 0 };
      if (rating.solved) row.solved += 1;
      else row.unsolved += 1;
      ratingsByProblem.set(rating.problem_id, row);
    }
  }

  const periodStart = now - days * MS_PER_DAY;
  const inPeriod = appeals.filter((appeal) => Date.parse(appeal.created_at) >= periodStart);

  return {
    days,
    settings: {
      systemic_min_reports: direction.settings?.systemic_min_reports,
      systemic_radius_m: direction.settings?.systemic_radius_m,
      systemic_window_days: direction.settings?.systemic_window_days,
      topic_review_direct: direction.settings?.topic_review_direct,
      topic_review_hours: direction.settings?.topic_review_hours,
    },
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME ?? null,
    // Demo rows are shown with a mark, so nobody takes them for real appeals.
    demo: {
      appeals: appeals.filter((appeal) => appeal.is_demo).length,
      problems: problems.filter((problem) => problem.is_demo).length,
    },
    topics,
    services,
    districts,
    analytics: buildVoiceAnalytics({ appeals, topics, districts, days, now }),
    cells: buildPublicCells(inPeriod.map(({ is_demo: _demo, ...appeal }) => appeal)),
    problems: problems.map(({ center_lat, center_lng, ...problem }) => ({
      ...problem,
      ...publicProblemCenter({ center_lat, center_lng }),
      overdue: problem.status === 'open' && Date.parse(problem.due_at) < now,
      support_count: supportByProblem.get(problem.id) ?? 0,
      updates: updatesByProblem.get(problem.id) ?? [],
      ratings: ratingsByProblem.get(problem.id) ?? null,
    })),
    log: log ?? [],
  };
}

/** Appeals with text and address, for staff only. Demo roles see demo rows only. */
export async function readVoiceAppeals(slug, { demoOnly }) {
  const supabase = createServiceSupabaseClient();
  const { data: direction, error } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .eq('module', 'district_voice')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!direction) return null;

  let query = supabase
    .from('voice_appeals')
    .select('id,topic_id,district_id,problem_id,address,body,source,created_at,photo_url')
    .eq('direction_id', direction.id)
    .order('created_at', { ascending: false })
    .limit(STAFF_LIST_LIMIT);
  if (demoOnly) query = query.eq('is_demo', true);

  const { data, error: readError } = await query;
  if (readError) throw new Error(readError.message);
  return withSignedPhotos(supabase, data ?? []);
}
