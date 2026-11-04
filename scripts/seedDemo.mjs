#!/usr/bin/env node
/**
 * Fill both directions with demo data. Safe to re-run: it replaces earlier demo
 * data, and refuses to touch a direction that holds real (non-demo) rows.
 * Everything here is invented: addresses, texts and history.
 *
 * Live scenarios run through the real rule functions, so tasks and the journal
 * are what the rules actually produce. Only the month of history is inserted
 * directly, because the rules can't backdate.
 *
 * Run: node --env-file=.env.local scripts/seedDemo.mjs
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const WASTE_SLUG = 'waste-konaev';
const VOICE_SLUG = 'voice-abai';
const BUCKET = 'reports-images';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HISTORY_DAYS = 28;
const NOW = Date.now();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** Same data on every run. */
function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = createRandom(20261105);
const between = (min, max) => min + random() * (max - min);
const pick = (items) => items[Math.floor(random() * items.length)];
const iso = (time) => new Date(time).toISOString();

async function must(query, action) {
  const { data, error } = await query;
  if (error) throw new Error(`${action}: ${error.message}`);
  return data;
}

async function count(table, apply) {
  const { count: total, error } = await apply(
    supabase.from(table).select('*', { count: 'exact', head: true }),
  );
  if (error) throw new Error(`count ${table}: ${error.message}`);
  return total;
}

async function readDirection(slug) {
  return must(supabase.from('directions').select('id').eq('slug', slug).single(), `read ${slug}`);
}

/** Stop before deleting anything if a direction already holds real data. */
async function assertOnlyDemoData(wasteId, voiceId) {
  const real = {
    waste_sites: await count('waste_sites', (q) =>
      q.eq('direction_id', wasteId).eq('is_demo', false),
    ),
    voice_appeals: await count('voice_appeals', (q) =>
      q.eq('direction_id', voiceId).eq('is_demo', false),
    ),
    voice_problems: await count('voice_problems', (q) =>
      q.eq('direction_id', voiceId).eq('is_demo', false),
    ),
  };
  if (Object.values(real).some((total) => total > 0)) {
    throw new Error(`Real data found, nothing was changed: ${JSON.stringify(real)}`);
  }
}

async function clearDemoData(wasteId, voiceId) {
  await must(supabase.from('waste_sites').delete().eq('direction_id', wasteId), 'clear sites');
  await must(supabase.from('voice_appeals').delete().eq('direction_id', voiceId), 'clear appeals');
  await must(
    supabase.from('voice_problems').delete().eq('direction_id', voiceId),
    'clear problems',
  );
  for (const id of [wasteId, voiceId]) {
    await must(supabase.from('automation_log').delete().eq('direction_id', id), 'clear journal');
    await must(
      supabase.from('notification_events').delete().contains('metadata', { direction_id: id }),
      'clear notifications',
    );
  }
}

async function uploadDemoPhoto(localPath, key) {
  await must(
    supabase.storage
      .from(BUCKET)
      .upload(key, readFileSync(localPath), { contentType: 'image/jpeg', upsert: true }),
    `upload ${key}`,
  );
  return supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
}

/* ------------------------------ Waste sites ------------------------------ */

const STREETS = [
  'Абая',
  'Жамбыла',
  'Сейфуллина',
  'Мектеп',
  'Орталық',
  'Достық',
  'Бірлік',
  'Жастар',
  'Гагарина',
  'Тәуелсіздік',
];

// Inside Shengeldy village, read off the map.
const SITE_AREA = { lat: [43.9815, 43.9885], lng: [77.453, 77.47] };
const SITE_JITTER_DEGREES = 0.0005;
const LOCAL_UTC_OFFSET_HOURS = 5;
const SITE_COLUMNS = 10;
const SITE_ROWS = 5;
const SITE_COUNT = SITE_COLUMNS * SITE_ROWS;

// More overflows after the weekend and before it, so the weekday chart has a story.
const WEEKDAY_WEIGHT = { 0: 0.6, 1: 1.7, 2: 0.9, 3: 0.8, 4: 0.9, 5: 1.4, 6: 0.7 };

function buildSiteRows() {
  const latStep = (SITE_AREA.lat[1] - SITE_AREA.lat[0]) / (SITE_ROWS - 1);
  const lngStep = (SITE_AREA.lng[1] - SITE_AREA.lng[0]) / (SITE_COLUMNS - 1);
  return Array.from({ length: SITE_COUNT }, (_, index) => ({
    address: `Шенгельды, ул. ${STREETS[index % STREETS.length]}, ${index + 1}`,
    lat:
      SITE_AREA.lat[0] +
      Math.floor(index / SITE_COLUMNS) * latStep +
      between(-SITE_JITTER_DEGREES, SITE_JITTER_DEGREES),
    lng:
      SITE_AREA.lng[0] +
      (index % SITE_COLUMNS) * lngStep +
      between(-SITE_JITTER_DEGREES, SITE_JITTER_DEGREES),
    container_count: Math.floor(between(1, 6)),
  }));
}

function buildWasteHistory(sites, photos, directionId) {
  const reports = [];
  const tasks = [];
  const log = [];
  // A few sites overflow far more often: those top the summary.
  const hotSites = new Set(
    sites
      .slice(0, 50)
      .filter((_, index) => index % 7 === 0)
      .map((s) => s.id),
  );

  for (const site of sites) {
    const rate = hotSites.has(site.id) ? 0.34 : 0.06;
    let busyUntil = 0;

    for (let daysAgo = HISTORY_DAYS; daysAgo >= 2; daysAgo -= 1) {
      const dayStart = NOW - daysAgo * DAY;
      const createdAt = dayStart + between(1, 6) * HOUR;
      const weekday = new Date(createdAt + LOCAL_UTC_OFFSET_HOURS * HOUR).getUTCDay();
      if (dayStart < busyUntil || random() > rate * WEEKDAY_WEIGHT[weekday]) continue;

      const reactionHours = random() < 0.1 ? between(25, 34) : between(5, 23);
      const photoAt = createdAt + reactionHours * HOUR;
      const closedAt = photoAt + between(0.5, 4) * HOUR;
      const repeats = random() < 0.3 ? Math.floor(between(1, 3)) : 0;
      busyUntil = closedAt + DAY;

      for (let n = 0; n <= repeats; n += 1) {
        reports.push({
          site_id: site.id,
          status: 'overflowing',
          reporter_role: n === 0 ? pick(['resident', 'resident', 'inspector']) : 'resident',
          photo_url: photos.overflow,
          created_at: iso(createdAt + n * between(1, 3) * HOUR),
        });
      }
      reports.push({
        site_id: site.id,
        status: 'clean',
        reporter_role: 'inspector',
        photo_url: photos.clean,
        created_at: iso(closedAt),
      });

      const taskId = crypto.randomUUID();
      tasks.push({
        id: taskId,
        site_id: site.id,
        status: 'done',
        before_photo_url: photos.overflow,
        after_photo_url: photos.clean,
        after_photo_at: iso(photoAt),
        report_count: repeats + 1,
        due_at: iso(createdAt + DAY),
        escalated_at: reactionHours > 24 ? iso(createdAt + DAY) : null,
        photo_check: random() < 0.7 ? 'match' : 'doubt',
        created_at: iso(createdAt),
        closed_at: iso(closedAt),
      });

      const entry = (at, rule, summary, isAutomatic = true) => ({
        direction_id: directionId,
        created_at: iso(at),
        is_automatic: isAutomatic,
        rule,
        summary,
        entity_type: 'waste_task',
        entity_id: taskId,
      });
      log.push(
        entry(
          createdAt,
          'overflow_creates_task',
          `Площадка ${site.code} переполнена: создано задание перевозчику`,
        ),
        entry(
          photoAt,
          'employee_confirms_close',
          `Площадка ${site.code}: фото «после» получено, задание передано сотруднику`,
        ),
        entry(
          closedAt,
          'manual_review',
          `Площадка ${site.code}: сотрудник подтвердил вывоз`,
          false,
        ),
      );
      if (reactionHours > 24) {
        log.push(
          entry(
            createdAt + DAY,
            'task_overdue_escalates',
            `Площадка ${site.code}: срок вывоза прошёл, эскалация в акимат`,
          ),
        );
      }
    }
  }
  return { reports, tasks, log };
}

/** Where each site stands now. Most were checked recently; a few have gone stale. */
function buildCurrentStatuses(sites, photos) {
  const reports = [];
  const updates = [];
  for (const [index, site] of sites.entries()) {
    const stale = index % 11 === 5;
    const at = NOW - (stale ? between(30, 70) : between(1, 20)) * HOUR;
    const status = random() < 0.68 ? 'clean' : 'full';
    const photo = status === 'clean' ? photos.clean : photos.overflow;
    reports.push({
      site_id: site.id,
      status,
      reporter_role: pick(['resident', 'inspector', 'carrier']),
      photo_url: photo,
      created_at: iso(at),
    });
    updates.push({
      id: site.id,
      current_status: status,
      status_at: iso(at),
      status_photo_url: photo,
    });
  }
  return { reports, updates };
}

const carrierClose = (taskId, afterUrl, check, note) =>
  supabase.rpc('waste_close_task', {
    p_task_id: taskId,
    p_after_photo_url: afterUrl,
    p_photo_check: check,
    p_photo_check_note: note,
    p_actor_role: 'carrier',
    p_via_demo: true,
  });

const reportOverflow = (siteId, photo, role = null) =>
  must(
    supabase.rpc('waste_submit_status', {
      p_site_id: siteId,
      p_status: 'overflowing',
      p_photo_url: photo,
      p_demo_role: role,
    }),
    'report overflow',
  );

/** The scenarios to show, on the last sites so they stand apart from the history. */
async function runWasteScenarios(sites, photos) {
  const [done, review, open, overdueA, overdueB] = sites.slice(-5);

  // Overflow -> task -> "after" photo -> employee confirms.
  const first = await reportOverflow(done.id, photos.overflow);
  await must(
    carrierClose(first.task_id, photos.clean, 'match', 'То же место, мусор убран.'),
    'close',
  );
  await must(
    supabase.rpc('waste_review_task', {
      p_task_id: first.task_id,
      p_approve: true,
      p_demo_role: 'akimat',
    }),
    'review',
  );

  // Waiting for an employee: confirm or return it during the demo.
  const second = await reportOverflow(review.id, photos.overflow, 'inspector');
  await must(
    carrierClose(
      second.task_id,
      photos.clean,
      'doubt',
      'Ракурс отличается, нужен просмотр сотрудником.',
    ),
    'close for review',
  );

  // In progress: close it as the carrier during the demo.
  await reportOverflow(open.id, photos.overflow);

  // Overdue -> escalation by the real rule.
  for (const site of [overdueA, overdueB]) {
    const { task_id: taskId } = await reportOverflow(site.id, photos.overflow);
    await must(
      supabase
        .from('waste_tasks')
        .update({ created_at: iso(NOW - 27 * HOUR), due_at: iso(NOW - 3 * HOUR) })
        .eq('id', taskId),
      'backdate task',
    );
    // A second report today keeps the site red on the map.
    await reportOverflow(site.id, photos.overflow);
  }

  const rules = await must(supabase.rpc('waste_run_rules'), 'run waste rules');
  return { done, review, open, overdue: [overdueA, overdueB], rules };
}

async function seedWaste(directionId) {
  await must(
    supabase
      .from('directions')
      .update({ map_lat: 43.985, map_lng: 77.4615, map_zoom: 14 })
      .eq('id', directionId),
    'center map',
  );

  const photos = {
    overflow: await uploadDemoPhoto(
      'public/demo-reports/waste-overflow-before.jpg',
      'demo-waste-overflow.jpg',
    ),
    clean: await uploadDemoPhoto(
      'public/demo-reports/waste-clean-after.jpg',
      'demo-waste-clean.jpg',
    ),
  };

  await must(
    supabase.rpc('waste_import_sites', {
      p_direction_slug: WASTE_SLUG,
      p_rows: buildSiteRows(),
      p_demo_role: 'akimat',
    }),
    'import sites',
  );
  const sites = await must(
    supabase.from('waste_sites').select('id,code').eq('direction_id', directionId).order('code'),
    'read sites',
  );

  const history = buildWasteHistory(sites.slice(0, -5), photos, directionId);
  const current = buildCurrentStatuses(sites.slice(0, -5), photos);

  await must(supabase.from('waste_tasks').insert(history.tasks), 'insert tasks');
  await must(
    supabase.from('waste_status_reports').insert([...history.reports, ...current.reports]),
    'insert reports',
  );
  await must(supabase.from('automation_log').insert(history.log), 'insert journal');
  for (const { id, ...fields } of current.updates) {
    await must(supabase.from('waste_sites').update(fields).eq('id', id), 'update site');
  }

  const scenarios = await runWasteScenarios(sites, photos);
  return { sites: sites.length, historyTasks: history.tasks.length, ...scenarios };
}

/* ------------------------------ District voice ------------------------------ */

const BODIES = {
  'Вода и канализация': [
    'Нет воды второй день',
    'Слабый напор воды',
    'Течёт труба во дворе',
    'Запах из канализации',
  ],
  'Дороги и тротуары': [
    'Яма на проезжей части',
    'Разбит тротуар',
    'Нет дорожной разметки',
    'После ремонта не убрали мусор',
  ],
  'Уличное освещение': ['Не горит фонарь', 'Темно на всей улице вечером', 'Фонарь горит днём'],
  Отопление: ['Холодные батареи', 'Отопление включили не во всём доме', 'Слабо греют батареи'],
  'Мусор и благоустройство': [
    'Давно не вывозили мусор',
    'Стихийная свалка',
    'Нужна урна у остановки',
    'Сломана детская площадка',
  ],
  'Общественный транспорт': [
    'Автобус ходит редко',
    'Нет расписания на остановке',
    'Сломан навес остановки',
  ],
  Другое: ['Бродячие собаки во дворе', 'Вопрос по работе акимата'],
};

// Heating climbs and transport falls, so "Темы и районы" has growth to show.
const RECENT_WEIGHT = {
  'Вода и канализация': 3,
  'Дороги и тротуары': 3,
  'Уличное освещение': 2,
  Отопление: 6,
  'Мусор и благоустройство': 3,
  'Общественный транспорт': 1,
  Другое: 1,
};
const EARLIER_WEIGHT = {
  'Вода и канализация': 3,
  'Дороги и тротуары': 4,
  'Уличное освещение': 2,
  Отопление: 1,
  'Мусор и благоустройство': 3,
  'Общественный транспорт': 4,
  Другое: 1,
};

const CLUSTERS = [
  {
    topic: 'Вода и канализация',
    lat: 50.418,
    lng: 80.255,
    size: 9,
    place: 'Семей, микрорайон Восточный',
  },
  { topic: 'Дороги и тротуары', lat: 50.405, lng: 80.215, size: 7, place: 'Семей, район вокзала' },
  { topic: 'Уличное освещение', lat: 47.964, lng: 80.436, size: 6, place: 'Аягоз, центр' },
  { topic: 'Мусор и благоустройство', lat: 50.756, lng: 78.542, size: 5, place: 'Курчатов, центр' },
];
const APPEAL_TOTAL = 100;
const NOISE_DAYS = 60;
const RECENT_DAYS = 30;
const SOURCES = ['manual', 'manual', 'telegram', 'telegram', 'voice', 'csv'];

function weightedPick(weights) {
  const entries = Object.entries(weights);
  let left = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [name, weight] of entries) {
    left -= weight;
    if (left <= 0) return name;
  }
  return entries[0][0];
}

function buildAppeals(topicIds, districts) {
  const appeals = [];

  for (const cluster of CLUSTERS) {
    for (let n = 0; n < cluster.size; n += 1) {
      appeals.push({
        topic: cluster.topic,
        lat: cluster.lat + between(-0.001, 0.001),
        lng: cluster.lng + between(-0.001, 0.001),
        address: cluster.place,
        body: pick(BODIES[cluster.topic]),
        created_at: iso(NOW - between(1, 24) * DAY),
      });
    }
  }

  while (appeals.length < APPEAL_TOTAL) {
    const daysAgo = between(0.5, NOISE_DAYS);
    const topic = weightedPick(daysAgo <= RECENT_DAYS ? RECENT_WEIGHT : EARLIER_WEIGHT);
    const district = pick(districts);
    const addressOnly = random() < 0.15;
    // Spread widely, so scattered appeals don't form a cluster by chance.
    appeals.push({
      topic,
      lat: addressOnly ? null : district.center_lat + between(-0.12, 0.12),
      lng: addressOnly ? null : district.center_lng + between(-0.12, 0.12),
      address: addressOnly ? `${district.aliases[0]}, центр` : `${district.name}`,
      body: pick(BODIES[topic]),
      created_at: iso(NOW - daysAgo * DAY),
    });
  }

  return appeals
    .map((appeal) => ({ ...appeal, topic_id: topicIds.get(appeal.topic) }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function seedVoice(directionId) {
  const topics = await must(
    supabase.from('voice_topics').select('id,name').eq('direction_id', directionId),
    'read topics',
  );
  const districts = await must(
    supabase
      .from('voice_districts')
      .select('name,aliases,center_lat,center_lng')
      .eq('direction_id', directionId),
    'read districts',
  );
  const appeals = buildAppeals(new Map(topics.map((topic) => [topic.name, topic.id])), districts);

  for (const appeal of appeals) {
    await must(
      supabase.rpc('voice_submit_appeal', {
        p_direction_slug: VOICE_SLUG,
        p_topic_id: appeal.topic_id,
        p_lat: appeal.lat,
        p_lng: appeal.lng,
        p_address: appeal.address,
        p_body: appeal.body,
        p_source: pick(SOURCES),
        p_actor_role: 'operator',
        p_via_demo: true,
        p_created_at: appeal.created_at,
      }),
      'submit appeal',
    );
  }

  const problems = await must(
    supabase.from('voice_problems').select('id,topic_id').eq('direction_id', directionId),
    'read problems',
  );
  const byTopic = new Map(topics.map((topic) => [topic.id, topic.name]));
  const find = (name) => problems.find((problem) => byTopic.get(problem.topic_id) === name);

  // One overdue, escalated by the real rule; one closed with a note.
  const overdue = find('Дороги и тротуары');
  if (overdue) {
    await must(
      supabase
        .from('voice_problems')
        .update({ due_at: iso(NOW - 2 * DAY) })
        .eq('id', overdue.id),
      'backdate problem',
    );
    await must(supabase.rpc('voice_run_rules'), 'run voice rules');
  }
  const closed = find('Мусор и благоустройство');
  if (closed) {
    await must(
      supabase.rpc('voice_resolve_problem', {
        p_problem_id: closed.id,
        p_note: 'Ликвидирована свалка, установлены дополнительные контейнеры.',
        p_actor_role: 'service',
        p_via_demo: true,
      }),
      'resolve problem',
    );
  }

  return { appeals: appeals.length, problems: problems.length };
}

const waste = await readDirection(WASTE_SLUG);
const voice = await readDirection(VOICE_SLUG);

await assertOnlyDemoData(waste.id, voice.id);
await clearDemoData(waste.id, voice.id);

const wasteResult = await seedWaste(waste.id);
const voiceResult = await seedVoice(voice.id);

console.log(
  JSON.stringify(
    {
      waste: {
        sites: wasteResult.sites,
        historyTasks: wasteResult.historyTasks,
        rules: wasteResult.rules,
        confirmed: wasteResult.done.code,
        needsReview: wasteResult.review.code,
        inProgress: wasteResult.open.code,
        overdue: wasteResult.overdue.map((site) => site.code),
      },
      voice: voiceResult,
    },
    null,
    2,
  ),
);
