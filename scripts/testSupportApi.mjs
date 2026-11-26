#!/usr/bin/env node
/**
 * «Поддержать» against a running site and the real database.
 * Creates one demo problem (is_demo) in Абай, votes on it and removes it with
 * its support rows. No Telegram message is sent.
 *
 *   ENABLE_RATE_LIMIT=false npm run dev      (the generic limiter off; the
 *   node --env-file=.env.local scripts/testSupportApi.mjs   database limits still apply)
 * Run: npm run test:support-api   (E2E_ORIGIN defaults to http://localhost:3000)
 */
import { randomUUID } from 'node:crypto';
import { admin, caller, checker, deleteAppeals, runSteps } from './ticketTestKit.mjs';

const ORIGIN = process.env.E2E_ORIGIN ?? 'http://localhost:3000';
const TERRITORY = 'voice-abai';
const { check, failures } = checker();
const call = caller(ORIGIN);
const created = { problemId: null };
const vote = (id, supporter, on) =>
  call('POST', `/api/public/problems/${id}/support`, { supporter, on });
const leaks = (text) => ['supporter', 'ip', 'hash'].filter((k) => text.includes(`"${k}`));

async function makeProblem() {
  const { data: direction } = await admin
    .from('directions')
    .select('id')
    .eq('slug', TERRITORY)
    .single();
  const { data: topic } = await admin
    .from('voice_topics')
    .select('id,service_id')
    .eq('direction_id', direction.id)
    .limit(1)
    .single();
  const { data, error } = await admin
    .from('voice_problems')
    .insert({
      direction_id: direction.id,
      topic_id: topic.id,
      service_id: topic.service_id,
      center_lat: 43.25,
      center_lng: 76.9,
      appeal_count: 1,
      is_demo: true,
      status: 'open',
      due_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    })
    .select('id')
    .single();
  if (error) throw new Error(`test problem: ${error.message}`);
  created.problemId = data.id;
  return data.id;
}

async function cleanup() {
  console.log('\nCleanup');
  const id = created.problemId;
  const errors = await runSteps([
    [
      'supports',
      async () => {
        if (!id) return;
        const { error } = await admin.from('voice_problem_supports').delete().eq('problem_id', id);
        if (error) throw error;
      },
    ],
    [
      'problem',
      async () => {
        const errs = await deleteAppeals([], id ? [id] : []);
        if (errs.length) throw new Error(errs.join('; '));
      },
    ],
    [
      'leftovers',
      async () => {
        if (!id) return;
        const s = await admin
          .from('voice_problem_supports')
          .select('problem_id', { count: 'exact', head: true })
          .eq('problem_id', id);
        const p = await admin
          .from('voice_problems')
          .select('id', { count: 'exact', head: true })
          .eq('id', id);
        if (s.error || p.error) throw new Error((s.error ?? p.error).message);
        console.log(`  left: ${JSON.stringify({ supports: s.count, problems: p.count })}`);
        check(s.count === 0 && p.count === 0, 'nothing of the test remains');
      },
    ],
  ]);
  for (const e of errors) check(false, `cleanup step failed: ${e}`);
}

async function main() {
  const id = await makeProblem();
  const a = randomUUID();
  const b = randomUUID();

  console.log('Vote');
  const first = await vote(id, a, true);
  check(
    first.res.status === 200 && first.json?.support_count === 1 && first.json?.supported === true,
    'vote: 1 and supported',
    `${first.res.status} ${first.text}`,
  );
  check(first.res.headers.get('cache-control') === 'no-store', 'answer is no-store');
  check(
    JSON.stringify(Object.keys(first.json ?? {}).sort()) ===
      JSON.stringify(['support_count', 'supported']),
    'only support_count and supported come back',
  );
  const again = await vote(id, a, true);
  check(again.json?.support_count === 1, 'same supporter again: still 1', again.text);
  const other = await vote(id, b, true);
  check(other.res.status === 429, 'another supporter from the same address: 429', other.text);
  check(
    other.json?.error === 'С этого адреса уже поддержали — попробуйте позже',
    'refusal message is the neutral one',
    other.text,
  );
  check(leaks(other.text).length === 0, 'refusal leaks nothing');

  console.log('\nThe count reaches the residents');
  const feed = await call('GET', `/api/public/reports?territory=${TERRITORY}`);
  const item = (feed.json?.items ?? []).find((x) => x.problem_id === id);
  check(
    item?.support_count === 1,
    'public report shows support_count 1',
    String(item?.support_count),
  );

  console.log('\nRemove');
  const off = await vote(id, a, false);
  check(
    off.res.status === 200 && off.json?.support_count === 0 && off.json?.supported === false,
    'remove: 0 and not supported',
    off.text,
  );

  console.log('\nBad requests');
  const badId = await vote('not-a-uuid', a, true);
  check(badId.res.status === 400, 'bad problem id: 400', String(badId.res.status));
  const badSupporter = await vote(id, 'nope', true);
  check(badSupporter.res.status === 400, 'bad supporter: 400', String(badSupporter.res.status));
  const badOn = await call('POST', `/api/public/problems/${id}/support`, {
    supporter: a,
    on: 'yes',
  });
  check(badOn.res.status === 400, 'on not boolean: 400', String(badOn.res.status));
  const unknown = await vote(randomUUID(), a, true);
  check(unknown.res.status === 404, 'unknown problem: 404', String(unknown.res.status));

  console.log('\nClosed problem');
  const { error } = await admin
    .from('voice_problems')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`resolve: ${error.message}`);
  const closed = await vote(id, a, true);
  check(
    closed.res.status === 409 && closed.json?.error === 'Проблема уже решена',
    'resolved problem: 409',
    `${closed.res.status} ${closed.text}`,
  );
}

try {
  await main();
} catch (error) {
  check(false, `run failed: ${error.message}`);
} finally {
  await cleanup();
}
console.log(failures() === 0 ? '\nall passed' : `\n${failures()} failed`);
process.exit(failures() === 0 ? 0 : 1);
