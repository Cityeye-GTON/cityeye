#!/usr/bin/env node
/**
 * npm run demo:refresh — fresh demo data for both pilots, counted back from now.
 *
 * Writes lib/demo/timeline.js through scripts/demo/data.mjs (replaces every demo
 * row, touches no real one, stops if a direction holds real rows), then checks
 * the result the way the audience will see it:
 *   - the situation center of both territories (readVoiceSituation,
 *     readWasteSituation): resolved, open, overdue, systemic; overflowing,
 *     tasks in work, overdue, no stale site;
 *   - /api/public/stats of the live residents' site: resolved and in work;
 *   - 0 new rows in telegram_outbox since the start (every chat).
 * Safe to run again at any time, also after a run that stopped halfway.
 *
 * Run: node --env-file=.env.local scripts/demo/refresh.mjs
 * Exit 0: written and every check passed. Exit 1: a check failed or the
 * write stopped (the reason is printed).
 */
import { buildDemoTimeline } from '../../lib/demo/timeline.js';
import { createDemoClient, writeDemoData, WASTE_SLUG, VOICE_SLUG } from './data.mjs';
import { reportOutbox, startOutboxGuard } from './outboxGuard.mjs';

const SITE = (process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev').replace(
  /\/$/,
  '',
);
const FETCH_LIMIT_MS = 20_000;
// The residents' site remembers its numbers for 60 s.
const STATS_TRIES = 4;
const DAY = 86_400_000;
const STATS_WAIT_MS = 35_000;

const checks = [];
function check(label, ok, value) {
  checks.push(ok);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}: ${JSON.stringify(value)}`);
}

async function checkSituation() {
  const { readVoiceSituation, readWasteSituation } =
    await import('../../lib/server/situationRead.js');
  console.log('situation center, Абай');
  const voice = (await readVoiceSituation(VOICE_SLUG)).kpi;
  check('resolved in 7 days', voice.resolved_7d.value > 0, voice.resolved_7d);
  check('open', voice.open > 0, voice.open);
  check('overdue', voice.overdue >= 1, voice.overdue);
  check('systemic', voice.systemic >= 1, voice.systemic);
  check('new appeals in 7 days', voice.new_appeals_7d.value > 0, voice.new_appeals_7d);

  console.log('situation center, Қонаев');
  const waste = (await readWasteSituation(WASTE_SLUG)).kpi;
  check('overflowing (fresh)', waste.overflowing >= 3, waste.overflowing);
  check('tasks in work', waste.tasks_open > 0, waste.tasks_open);
  check('tasks overdue', waste.tasks_overdue >= 1, waste.tasks_overdue);
  check('sites without fresh data', waste.stale_sites === 0, waste.stale_sites);
}

async function readStats(slug) {
  const response = await fetch(`${SITE}/api/public/stats?territory=${slug}`, {
    signal: AbortSignal.timeout(FETCH_LIMIT_MS),
  });
  if (!response.ok) throw new Error(`stats ${slug}: HTTP ${response.status}`);
  return response.json();
}

/**
 * What the residents' site must show for the fresh data, so the old (also
 * non-zero) numbers it may still remember are not taken for the new ones.
 */
function expectedStats(timeline, now) {
  const month = now - 30 * DAY;
  const recent = (at) => Date.parse(at) >= month;
  const { problems } = timeline.voice;
  const { tasks } = timeline.waste;
  return {
    [VOICE_SLUG]: {
      resolved: problems.filter((p) => p.status === 'resolved' && recent(p.resolved_at)).length,
      in_work: problems.filter((p) => p.status === 'open').length,
    },
    [WASTE_SLUG]: {
      resolved: tasks.filter((t) => t.status === 'done' && recent(t.closed_at)).length,
      in_work: tasks.filter((t) => t.status !== 'done').length,
    },
  };
}

async function checkPublicStats(expected) {
  for (const slug of [VOICE_SLUG, WASTE_SLUG]) {
    const want = expected[slug];
    let stats = null;
    for (let attempt = 1; attempt <= STATS_TRIES; attempt += 1) {
      try {
        stats = await readStats(slug);
        if (stats.resolved === want.resolved && stats.in_work === want.in_work) break;
      } catch (error) {
        stats = { error: error.message };
      }
      if (attempt < STATS_TRIES) await new Promise((r) => setTimeout(r, STATS_WAIT_MS));
    }
    console.log(`residents' site, ${slug} (expected ${JSON.stringify(want)})`);
    check(
      'resolved in 30 days',
      stats.resolved > 0 && stats.resolved === want.resolved,
      stats.resolved ?? stats,
    );
    check('in work', stats.in_work > 0 && stats.in_work === want.in_work, stats.in_work ?? stats);
  }
}

const supabase = createDemoClient();
const guard = await startOutboxGuard(supabase);
const now = Date.now();
let failed = false;

try {
  const timeline = buildDemoTimeline(now);
  const result = await writeDemoData(supabase, timeline);
  console.log(`demo data written for ${new Date(now).toISOString()}:`);
  console.log(JSON.stringify(result, null, 2));
  await checkSituation();
  await checkPublicStats(expectedStats(timeline, now));
} catch (error) {
  console.error(`stopped: ${error.message}`);
  if (error.message.startsWith('Real rows would be touched')) {
    console.error(
      'Сначала уберите обращения показа/репетиции: npm run demo:cleanup-show -- --code АБ-… (по каждому номеру), потом повторите demo:refresh.',
    );
  }
  failed = true;
}

const clean = reportOutbox(await guard.newRows());
if (failed || !clean || checks.some((ok) => !ok)) {
  console.log('\nNOT READY: see above. Running it again is safe.');
  process.exit(1);
}
console.log('\nREADY: demo data is fresh, nothing was sent to Telegram.');
process.exit(0);
