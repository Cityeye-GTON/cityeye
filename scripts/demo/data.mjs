/**
 * Writes the demo timeline (lib/demo/timeline.js) into the database for both
 * pilots. Safe to re-run, also after a run that stopped halfway: it first
 * removes every demo row of the two directions, then writes the whole story
 * again. It stops before changing anything if a direction holds real
 * (is_demo = false) sites, appeals or problems.
 *
 * Demo roles are off in both directions (directions.settings.demo_enabled),
 * and stay off. So demo rows are written directly with is_demo = true, and the
 * real rule functions run where they need no demo role:
 *   - overflow marks on the scenario sites go through waste_submit_status as a
 *     resident (the real overflow -> task rule; the carrier is not told, the
 *     site is demo);
 *   - the carrier's photo «после» goes through waste_close_task;
 *   - resolved problems go through voice_resolve_problem with the photo;
 *   - waste_run_rules and voice_run_rules escalate what is overdue (the same
 *     calls the 5-minute schedule makes). They act on ALL directions, not only
 *     the demo rows: safe only while the two pilots are the only directions
 *     and hold demo data only (the guard below checks the second part).
 *
 * Before deleting, it also counts the rows that cascade from or point at the
 * demo rows (watchers, owners, ratings, tickets...; lib/demo/refreshGuard.js).
 * Demo data never creates them, so they belong to real people: the refresh
 * stops and lists them. Telegram sessions on a demo site or task are only
 * detached (their draft cleared), the chat stays.
 * The rules stamp "now"; the rows are then moved to their place in the
 * timeline.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { decideRefresh, LINKED } from '../../lib/demo/refreshGuard.js';
import { must, mustCount } from './limit.mjs';

export { must };

export const WASTE_SLUG = 'waste-konaev';
export const VOICE_SLUG = 'voice-abai';
const BUCKET = 'reports-images';
const CHUNK = 500;
// Ids per `in (...)` filter: keeps the request URL short.
const ID_CHUNK = 100;

// Photos from the repository, in this project's own storage (upsert: same names every run).
const PHOTOS = {
  overflow: ['public/demo-reports/waste-overflow-before.jpg', 'demo-waste-overflow.jpg'],
  clean: ['public/demo-reports/waste-clean-after.jpg', 'demo-waste-clean.jpg'],
  road: ['public/demo-reports/road-repair-after.jpg', 'demo-voice-road-after.jpg'],
  lighting: ['public/demo-reports/lighting-restored-after.jpg', 'demo-voice-lighting-after.jpg'],
};

// Journal lines about demo rows (their entity is a site, task, problem or appeal).
const DEMO_ENTITY_TYPES = ['waste_task', 'waste_site', 'voice_problem', 'voice_appeal'];

export function createDemoClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.');
  return createClient(url, key, { auth: { persistSession: false } });
}

const chunks = (rows) =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) =>
    rows.slice(i * CHUNK, (i + 1) * CHUNK),
  );

async function insertAll(supabase, table, rows, action) {
  for (const part of chunks(rows)) await must(supabase.from(table).insert(part), action);
}

export async function readDirections(supabase) {
  const read = (slug) =>
    must(supabase.from('directions').select('id').eq('slug', slug).single(), `read ${slug}`);
  return { waste: await read(WASTE_SLUG), voice: await read(VOICE_SLUG) };
}

/** How many real rows each direction holds; all zero to go on. */
export async function countRealRows(supabase, { waste, voice }) {
  const count = (table, directionId) =>
    mustCount(
      supabase
        .from(table)
        .select('*', { count: 'exact', head: true })
        .eq('direction_id', directionId)
        .eq('is_demo', false),
      `count ${table}`,
    );
  return {
    waste_sites: await count('waste_sites', waste.id),
    voice_appeals: await count('voice_appeals', voice.id),
    voice_problems: await count('voice_problems', voice.id),
  };
}

const idChunks = (ids) =>
  Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, i) =>
    ids.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK),
  );

/** Ids of the demo rows a refresh deletes (and, for the guard, their reports and tickets). */
export async function readDemoIds(supabase, { waste, voice }) {
  const ids = (rows) => rows.map((row) => row.id);
  const sites = ids(
    await must(
      supabase.from('waste_sites').select('id').eq('direction_id', waste.id).eq('is_demo', true),
      'read demo sites',
    ),
  );
  const tasks = [];
  const reports = [];
  for (const part of idChunks(sites)) {
    tasks.push(
      ...ids(
        await must(
          supabase.from('waste_tasks').select('id').in('site_id', part),
          'read demo tasks',
        ),
      ),
    );
    for (let from = 0; ; from += 1000) {
      const rows = await must(
        supabase
          .from('waste_status_reports')
          .select('id')
          .in('site_id', part)
          .order('id')
          .range(from, from + 999),
        'read demo reports',
      );
      reports.push(...ids(rows));
      if (rows.length < 1000) break;
    }
  }
  const appeals = ids(
    await must(
      supabase.from('voice_appeals').select('id').eq('direction_id', voice.id).eq('is_demo', true),
      'read demo appeals',
    ),
  );
  const problems = ids(
    await must(
      supabase.from('voice_problems').select('id').eq('direction_id', voice.id).eq('is_demo', true),
      'read demo problems',
    ),
  );
  const tickets = [];
  for (const [kind, refs] of [
    ['voice_appeal', appeals],
    ['waste_report', reports],
  ]) {
    for (const part of idChunks(refs)) {
      const rows = await must(
        supabase.from('public_tickets').select('code').eq('kind', kind).in('ref_id', part),
        'read tickets of demo rows',
      );
      tickets.push(...rows.map((row) => row.code));
    }
  }
  return { sites, tasks, reports, appeals, problems, tickets };
}

/** Rows pointing at the demo rows, by LINKED key. */
export async function countLinked(supabase, demo) {
  const linked = {};
  for (const [key, table, column, of] of LINKED) {
    let total = 0;
    for (const part of idChunks(demo[of])) {
      let query = supabase.from(table).select('*', { count: 'exact', head: true }).in(column, part);
      if (key === 'public_tickets.voice_appeal') query = query.eq('kind', 'voice_appeal');
      if (key === 'public_tickets.waste_report') query = query.eq('kind', 'waste_report');
      total += await mustCount(query, `count ${key}`);
    }
    linked[key] = total;
  }
  return linked;
}

/** Clears the draft of Telegram sessions that point at a demo site or task. */
async function detachSessions(supabase, demo) {
  for (const part of idChunks(demo.sites)) {
    await must(
      supabase
        .from('telegram_sessions')
        .update({ site_id: null, status: null })
        .in('site_id', part),
      'detach sessions from demo sites',
    );
  }
  for (const part of idChunks(demo.tasks)) {
    await must(
      supabase
        .from('telegram_sessions')
        .update({ carrier_task_id: null, carrier_step: null, extension_hours: null })
        .in('carrier_task_id', part),
      'detach sessions from demo tasks',
    );
  }
}

/**
 * Removes every demo row of both directions. Runs only after the guard
 * (decideRefresh) let it go on, so every journal line about a site, task,
 * problem or appeal there is about demo data. Staff lines (members, settings, digests) stay.
 */
export async function clearDemoData(supabase, { waste, voice }, demo = null) {
  // Ticket numbers of demo appeals and reports: no foreign key removes them.
  // The guard let it go on, so none has a subscription.
  if (demo) {
    for (const [kind, refs] of [
      ['voice_appeal', demo.appeals],
      ['waste_report', demo.reports],
    ]) {
      for (const part of idChunks(refs)) {
        await must(
          supabase.from('public_tickets').delete().eq('kind', kind).in('ref_id', part),
          'clear tickets of demo rows',
        );
      }
    }
  }
  // Tasks, reports and watchers go with their sites (on delete cascade).
  await must(
    supabase.from('waste_sites').delete().eq('direction_id', waste.id).eq('is_demo', true),
    'clear sites',
  );
  await must(
    supabase.from('voice_appeals').delete().eq('direction_id', voice.id).eq('is_demo', true),
    'clear appeals',
  );
  await must(
    supabase.from('voice_problems').delete().eq('direction_id', voice.id).eq('is_demo', true),
    'clear problems',
  );
  for (const id of [waste.id, voice.id]) {
    await must(
      supabase
        .from('automation_log')
        .delete()
        .eq('direction_id', id)
        .in('entity_type', DEMO_ENTITY_TYPES),
      'clear journal',
    );
    for (const prefix of ['waste.%', 'voice.%']) {
      await must(
        supabase
          .from('notification_events')
          .delete()
          .like('kind', prefix)
          .contains('metadata', { direction_id: id }),
        'clear notifications',
      );
    }
  }
}

async function uploadPhotos(supabase) {
  const urls = {};
  for (const [name, [localPath, key]] of Object.entries(PHOTOS)) {
    await must(
      supabase.storage
        .from(BUCKET)
        .upload(key, readFileSync(localPath), { contentType: 'image/jpeg', upsert: true }),
      `upload ${key}`,
    );
    urls[name] = supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
  }
  return urls;
}

/* ------------------------------ Waste sites ------------------------------ */

async function writeWaste(supabase, directionId, timeline, photos) {
  const { sites, tasks, reports, siteStates } = timeline.waste;

  await must(
    supabase
      .from('directions')
      .update({ map_lat: 43.985, map_lng: 77.4615, map_zoom: 14 })
      .eq('id', directionId),
    'center map',
  );

  const inserted = await must(
    supabase
      .from('waste_sites')
      .insert(sites.map((site) => ({ ...site, direction_id: directionId, is_demo: true })))
      .select('id,code'),
    'insert sites',
  );
  const idByCode = new Map(inserted.map((row) => [row.code, row.id]));
  const siteId = (index) => idByCode.get(sites[index].code);

  // History and today's closed tasks, with their journal lines.
  const history = tasks.filter((task) => task.via === 'history');
  const taskRows = history.map((task) => ({
    id: crypto.randomUUID(),
    site_id: siteId(task.siteIndex),
    status: task.status,
    before_photo_url: photos[task.before_photo],
    after_photo_url: photos[task.after_photo],
    after_photo_at: task.after_photo_at,
    report_count: task.report_count,
    due_at: task.due_at,
    escalated_at: task.escalated_at,
    photo_check: task.photo_check,
    created_at: task.created_at,
    closed_at: task.closed_at,
  }));
  await insertAll(supabase, 'waste_tasks', taskRows, 'insert tasks');
  const journal = history.flatMap((task, i) =>
    task.events.map((event) => ({
      direction_id: directionId,
      created_at: event.at,
      is_automatic: event.automatic,
      rule: event.rule,
      summary: event.summary,
      entity_type: 'waste_task',
      entity_id: taskRows[i].id,
    })),
  );
  await insertAll(supabase, 'automation_log', journal, 'insert journal');

  await insertAll(
    supabase,
    'waste_status_reports',
    reports
      .filter((report) => report.via !== 'rule')
      .map((report) => ({
        site_id: siteId(report.siteIndex),
        status: report.status,
        reporter_role: report.reporter_role,
        photo_url: photos[report.photo],
        created_at: report.created_at,
      })),
    'insert reports',
  );

  // Live scenarios: residents' overflow marks through the real rule.
  for (const task of tasks.filter((item) => item.via === 'rule')) {
    const site = siteId(task.siteIndex);
    const marks = reports.filter(
      (report) => report.via === 'rule' && report.siteIndex === task.siteIndex,
    );
    let taskId = null;
    for (const mark of marks) {
      const result = await must(
        supabase.rpc('waste_submit_status', {
          p_site_id: site,
          p_status: 'overflowing',
          p_photo_url: photos.overflow,
          p_demo_role: null,
        }),
        'report overflow',
      );
      taskId ??= result.task_id;
      await must(
        supabase
          .from('waste_status_reports')
          .update({ created_at: mark.created_at })
          .eq('id', result.report_id),
        'place report in time',
      );
    }
    if (!taskId) throw new Error(`no task for ${sites[task.siteIndex].code}`);
    await must(
      supabase
        .from('waste_tasks')
        .update({ created_at: task.created_at, due_at: task.due_at })
        .eq('id', taskId),
      'place task in time',
    );
    await must(
      supabase
        .from('automation_log')
        .update({ created_at: task.created_at })
        .eq('entity_id', taskId)
        .eq('rule', 'overflow_creates_task'),
      'place journal in time',
    );

    if (task.status === 'needs_review') {
      await must(
        supabase.rpc('waste_close_task', {
          p_task_id: taskId,
          p_after_photo_url: photos[task.after_photo],
          p_photo_check: task.photo_check,
          p_photo_check_note: task.photo_check_note,
          p_actor_role: 'carrier',
          p_via_demo: false,
        }),
        'carrier sends photo',
      );
      await must(
        supabase
          .from('waste_tasks')
          .update({ after_photo_at: task.after_photo_at })
          .eq('id', taskId),
        'place photo in time',
      );
      await must(
        supabase
          .from('automation_log')
          .update({ created_at: task.after_photo_at })
          .eq('entity_id', taskId)
          .eq('rule', 'employee_confirms_close'),
        'place journal in time',
      );
    }
  }

  // Where every site stands now: its last mark.
  for (const state of siteStates) {
    await must(
      supabase
        .from('waste_sites')
        .update({
          current_status: state.status,
          status_at: state.status_at,
          status_photo_url: photos[state.photo],
          stale_logged_at: null,
        })
        .eq('id', siteId(state.siteIndex)),
      'site state',
    );
  }

  const rules = await must(supabase.rpc('waste_run_rules'), 'run waste rules');
  return { sites: inserted.length, tasks: tasks.length, reports: reports.length, rules };
}

/* ------------------------------ District voice ------------------------------ */

const distance = (aLat, aLng, bLat, bLng) => (aLat - bLat) ** 2 + (aLng - bLng) ** 2;

function nearestDistrict(districts, lat, lng) {
  return districts.reduce((best, district) =>
    distance(lat, lng, district.center_lat, district.center_lng) <
    distance(lat, lng, best.center_lat, best.center_lng)
      ? district
      : best,
  );
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

async function writeVoice(supabase, directionId, timeline, photos) {
  const { problems, appeals } = timeline.voice;
  const topics = await must(
    supabase.from('voice_topics').select('id,name,service_id').eq('direction_id', directionId),
    'read topics',
  );
  const services = await must(
    supabase.from('voice_services').select('id,name').eq('direction_id', directionId),
    'read services',
  );
  const districts = await must(
    supabase
      .from('voice_districts')
      .select('id,name,aliases,center_lat,center_lng,sort_order')
      .eq('direction_id', directionId)
      .order('sort_order')
      .order('name'),
    'read districts',
  );
  if (districts.length === 0) throw new Error('voice-abai has no districts');
  const topicByName = new Map(topics.map((topic) => [topic.name, topic]));
  const serviceName = new Map(services.map((service) => [service.id, service.name]));
  const topicOf = (name) => {
    const topic = topicByName.get(name);
    if (!topic) throw new Error(`voice-abai has no topic «${name}»`);
    return topic;
  };

  const problemRows = problems.map((problem) => {
    const topic = topicOf(problem.topic);
    const lat = problem.appeals.reduce((sum, a) => sum + a.lat, 0) / problem.appeals.length;
    const lng = problem.appeals.reduce((sum, a) => sum + a.lng, 0) / problem.appeals.length;
    return {
      id: crypto.randomUUID(),
      direction_id: directionId,
      topic_id: topic.id,
      service_id: topic.service_id,
      district_id: nearestDistrict(districts, problem.lat, problem.lng).id,
      center_lat: lat,
      center_lng: lng,
      appeal_count: problem.appeals.length,
      is_demo: true,
      status: 'open',
      due_at: problem.due_at,
      in_progress_at: problem.in_progress_at,
      created_at: problem.created_at,
    };
  });
  await insertAll(supabase, 'voice_problems', problemRows, 'insert problems');

  const appealRows = [];
  const journal = [];
  problems.forEach((problem, i) => {
    const row = problemRows[i];
    const service = serviceName.get(row.service_id) ?? 'служба';
    problem.appeals.forEach((appeal, n) => {
      const id = crypto.randomUUID();
      appealRows.push({
        id,
        direction_id: directionId,
        topic_id: row.topic_id,
        district_id: row.district_id,
        problem_id: row.id,
        lat: appeal.lat,
        lng: appeal.lng,
        address: appeal.address,
        body: appeal.body,
        source: appeal.source,
        is_demo: true,
        created_at: appeal.created_at,
      });
      // The same journal lines the appeal rule writes.
      if (n === 4) {
        journal.push({
          direction_id: directionId,
          created_at: appeal.created_at,
          rule: 'systemic_problem_created',
          summary: `Системная проблема «${problem.topic}»: 5 обращений. Ответственный: ${service}`,
          entity_type: 'voice_problem',
          entity_id: row.id,
        });
      } else if (n > 4) {
        journal.push({
          direction_id: directionId,
          created_at: appeal.created_at,
          rule: 'appeal_joins_problem',
          summary: `Новое обращение добавлено к системной проблеме «${problem.topic}»`,
          entity_type: 'voice_problem',
          entity_id: row.id,
        });
      }
    });
  });
  for (const appeal of appeals) {
    const district = districts[appeal.districtSlot % districts.length];
    // Every row names all columns: a bulk insert fills a missing one with null.
    appealRows.push({
      id: crypto.randomUUID(),
      direction_id: directionId,
      problem_id: null,
      topic_id: topicOf(appeal.topic).id,
      district_id: district.id,
      lat: appeal.addressOnly ? null : district.center_lat + appeal.offsetLat,
      lng: appeal.addressOnly ? null : district.center_lng + appeal.offsetLng,
      address: appeal.addressOnly
        ? `${capitalize(district.aliases?.[0] ?? district.name)}, центр`
        : district.name,
      body: appeal.body,
      source: appeal.source,
      is_demo: true,
      created_at: appeal.created_at,
    });
  }
  await insertAll(supabase, 'voice_appeals', appealRows, 'insert appeals');
  await insertAll(supabase, 'automation_log', journal, 'insert journal');

  // Resolved by the service through the real function, with the photo «после».
  for (const [i, problem] of problems.entries()) {
    if (problem.status !== 'resolved') continue;
    const id = problemRows[i].id;
    await must(
      supabase.rpc('voice_resolve_problem', {
        p_problem_id: id,
        p_note: problem.note,
        p_actor_role: 'service',
        p_via_demo: false,
        p_after_photo_url: photos[problem.after_photo],
      }),
      'resolve problem',
    );
    await must(
      supabase.from('voice_problems').update({ resolved_at: problem.resolved_at }).eq('id', id),
      'place resolution in time',
    );
    await must(
      supabase
        .from('automation_log')
        .update({ created_at: problem.resolved_at })
        .eq('entity_id', id)
        .eq('rule', 'problem_resolved'),
      'place journal in time',
    );
  }

  const rules = await must(supabase.rpc('voice_run_rules'), 'run voice rules');
  return { appeals: appealRows.length, problems: problemRows.length, rules };
}

/**
 * Replaces the demo data of both pilots with `timeline`. Throws, changing
 * nothing, when a direction holds real rows or real rows point at demo rows.
 */
export async function writeDemoData(supabase, timeline) {
  const directions = await readDirections(supabase);
  const real = await countRealRows(supabase, directions);
  const demo = await readDemoIds(supabase, directions);
  const decision = decideRefresh({ real, linked: await countLinked(supabase, demo) });
  if (!decision.go) throw new Error(decision.message);
  const photos = await uploadPhotos(supabase);
  if (Object.keys(decision.detach).length > 0) await detachSessions(supabase, demo);
  await clearDemoData(supabase, directions, demo);
  const waste = await writeWaste(supabase, directions.waste.id, timeline, photos);
  const voice = await writeVoice(supabase, directions.voice.id, timeline, photos);
  return { detached: decision.detach, waste, voice };
}
