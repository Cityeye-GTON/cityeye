#!/usr/bin/env node
/**
 * npm run demo:check — one hour before the show: is everything ready?
 *
 * Reads only. Every step has its own time limit (20 s), so a slow network
 * or a hung query ends in a named problem, never in a hang. The one slow
 * step, scripts/smokeLive.mjs, runs as a child process with its own limit
 * (180 s): it is the full check of the live sites and is not rewritten here.
 *
 * Steps: the three sites answer; smoke:live; the database answers in < 5 s;
 * every active waste site has a mark < 12 h old; the situation centers show
 * non-zero figures; the bot webhook answers 401 without the secret; cron jobs
 * (read through the read-only function cron_recent_status): no failed run in
 * 15 min, and a run in 15 min for every job scheduled every 5 min or oftener.
 *
 * Output: «ГОТОВО» or «НЕ ГОТОВО» and the numbered problems. Exit 0 / 1.
 * Run: node --env-file=.env.local scripts/demo/check.mjs
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { foldChecks, isFresh, judgeCron } from '../../lib/demo/showCheck.js';
import { createDemoClient, VOICE_SLUG, WASTE_SLUG } from './data.mjs';
import { withTimeout } from './limit.mjs';

const ABAI = process.env.ABAI_URL ?? 'https://abai.cityeye-mvp.workers.dev';
const KONAEV = process.env.KONAEV_URL ?? 'https://konaev.cityeye-mvp.workers.dev';
const PUBLIC = process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev';
const STEP_LIMIT_MS = 20_000;
const SMOKE_LIMIT_MS = 180_000;
const DB_LIMIT_MS = 5_000;
const FRESH_HOURS = 12;

const steps = [];

/** Runs one step with its own limit; a throw or a timeout is a failed step. */
async function step(name, fn, limitMs = STEP_LIMIT_MS) {
  try {
    const detail = await withTimeout(fn(), name, limitMs);
    steps.push({ name, ok: true, detail });
  } catch (error) {
    const message = String(error.message).replace(/^BLOCKED: /, '');
    steps.push({ name, ok: false, detail: message });
  }
}

/** Throws a short message unless `ok`. */
function need(ok, message) {
  if (!ok) throw new Error(message);
}

async function status(url, init) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(STEP_LIMIT_MS - 1_000),
    ...init,
  });
  await res.arrayBuffer();
  return res.status;
}

function runSmoke() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('../smokeLive.mjs', import.meta.url))],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`smoke:live did not finish in ${SMOKE_LIMIT_MS / 1000} s`));
    }, SMOKE_LIMIT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve('все проверки прошли');
      const failedLines = out.split('\n').filter((line) => line.includes('✗'));
      reject(new Error(`smoke:live: ${failedLines.join(' | ').trim() || `exit ${code}`}`));
    });
  });
}

const supabase = createDemoClient();
const now = Date.now();

for (const [name, url] of [
  ['сайт «Голос района» (Абай)', ABAI],
  ['сайт «Чистый район» (Қонаев)', KONAEV],
  ['сайт жителей', PUBLIC],
]) {
  await step(name, async () => {
    const code = await status(url);
    need(code === 200, `отвечает ${code}, нужен 200`);
  });
}

await step('smoke:live', () => runSmoke(), SMOKE_LIMIT_MS + 5_000);

await step(
  'база отвечает быстрее 5 с',
  async () => {
    const started = Date.now();
    const { error } = await supabase.from('directions').select('id').limit(1);
    need(!error, error?.message);
    const took = Date.now() - started;
    need(took < DB_LIMIT_MS, `ответила за ${(took / 1000).toFixed(1)} с`);
  },
  DB_LIMIT_MS + 1_000,
);

await step(`отметки площадок свежее ${FRESH_HOURS} ч`, async () => {
  const { data: direction, error: dirError } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', WASTE_SLUG)
    .maybeSingle();
  need(!dirError && direction, 'направление Қонаев не найдено');
  const { data: sites, error } = await supabase
    .from('waste_sites')
    .select('code,status_at')
    .eq('direction_id', direction.id)
    .eq('is_active', true);
  need(!error, error?.message);
  need(sites.length > 0, 'нет активных площадок');
  const stale = sites.filter((site) => !isFresh(site.status_at, now, FRESH_HOURS));
  need(
    stale.length === 0,
    `устарели ${stale.length} из ${sites.length}: ${stale
      .slice(0, 5)
      .map((site) => site.code)
      .join(', ')}`,
  );
  const newest = Math.max(...sites.map((site) => Date.parse(site.status_at)));
  return `свежая отметка ${((now - newest) / 3_600_000).toFixed(1)} ч назад`;
});

await step(
  'ситуационные центры не пустые',
  async () => {
    const { readVoiceSituation, readWasteSituation } =
      await import('../../lib/server/situationRead.js');
    const voice = (await readVoiceSituation(VOICE_SLUG))?.kpi;
    const waste = (await readWasteSituation(WASTE_SLUG))?.kpi;
    need(voice && waste, 'центр не прочитался');
    const empty = [];
    if (!(voice.open > 0)) empty.push('Абай: открытых 0');
    if (!(voice.resolved_7d?.value > 0)) empty.push('Абай: решено за 7 дн. 0');
    if (!(waste.overflowing > 0)) empty.push('Қонаев: переполнены 0');
    if (!(waste.tasks_open > 0)) empty.push('Қонаев: заданий в работе 0');
    need(empty.length === 0, empty.join('; '));
    return `Абай: открыто ${voice.open}, решено ${voice.resolved_7d.value}; Қонаев: переполнены ${waste.overflowing}, в работе ${waste.tasks_open}`;
  },
  STEP_LIMIT_MS,
);

await step('webhook бота без секрета отвечает 401', async () => {
  const code = await status(`${PUBLIC}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"update_id":1}',
  });
  need(code === 401, `ответил ${code}, нужен 401`);
});

await step('задачи по расписанию успешны за 15 мин', async () => {
  const { data, error } = await supabase.rpc('cron_recent_status', { p_minutes: 15 });
  need(!error, error?.message);
  const verdict = judgeCron(data, 15);
  need(verdict.ok, verdict.problems.join('; '));
  return `${data.length} задач, сбоев нет`;
});

const result = foldChecks(steps);
for (const item of steps) {
  const mark = item.skipped ? '??' : item.ok ? 'ok' : 'НЕТ';
  console.log(`  ${mark}  ${item.name}${item.detail ? `: ${item.detail}` : ''}`);
}
console.log('');
console.log(result.line);
for (const problem of result.problems) console.log(problem);
for (const note of result.notes) console.log(note);
process.exit(result.ready ? 0 : 1);
