#!/usr/bin/env node
/**
 * End-to-end check of resident tickets on the LIVE residents' site:
 * photo → submit → number → status by steps → resolved → «Нет» reopens →
 * test data removed. One submission (the live limit is 5 per 10 minutes).
 *
 * Only «Голос района» Абай is submitted to. A waste report in Конаев would
 * create a carrier task that writes to carriers in Telegram (waste_notify_carriers
 * has no demo exception), so for КН the live check is only that lookups
 * answer 404 cleanly; the КН path is covered by scripts/testTicketsDb.sql.
 *
 * The test appeal is placed in Семей more than 2 km from any appeal, so it
 * joins no real problem. The «staff» step makes a test problem for it alone
 * and closes it with the staff function voice_resolve_problem. Nobody watches
 * a web appeal, so no Telegram message is queued; the script counts
 * telegram_outbox rows made during the run.
 *
 * Run: node --env-file=.env.local scripts/e2eTicketsLive.mjs
 * E2E_PAUSE_DIR=<dir>: before cleanup, writes <dir>/t6-state.json with the
 * code and secret and waits (up to 15 min) for <dir>/t6-continue, for a
 * browser check of the pages.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BUCKET,
  admin,
  caller,
  checker,
  counterOk,
  deleteAppeals,
  leaksIn,
  readCounter,
  removePhoto,
  restoreCounter,
  runSteps,
  ticketPath,
  uploadTinyPhoto,
} from './ticketTestKit.mjs';

const ORIGIN = process.env.E2E_ORIGIN ?? 'https://cityeye.cityeye-mvp.workers.dev';
const TERRITORY = 'voice-abai';
const PLACE = { lat: 50.438, lng: 80.26 }; // город Семей, no appeal within 2 km
const STAGES = ['received', 'grouped', 'assigned', 'in_progress', 'resolved', 'reopened', 'closed'];
const PRIVATE = 'E2E-PRIVATE-TEXT';
const PRIVATE_ADDRESS = 'E2E-PRIVATE-ADDRESS';
const PAUSE_DIR = process.env.E2E_PAUSE_DIR;

const { check, fail, failures } = checker();
const call = caller(ORIGIN);
const leaks = (text) => leaksIn(text, [PRIVATE, PRIVATE_ADDRESS]);
const runStart = new Date().toISOString();
const created = { appealId: null, problemId: null, joined: null, photo: null, counter: null };

async function outboxSince() {
  const { count, error } = await admin
    .from('telegram_outbox')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', runStart);
  if (error) throw new Error(`outbox count: ${error.message}`);
  return count;
}

async function main() {
  console.log(`Live site: ${ORIGIN}\nRun started: ${runStart}`);
  console.log(`  telegram_outbox rows since start: ${await outboxSince()}`);
  created.counter = await readCounter(TERRITORY);

  console.log('\n1. Submit with a photo');
  const photo = await uploadTinyPhoto('e2e-live');
  created.photo = photo.name;
  const sent = await call('POST', '/api/public/reports', {
    territory: TERRITORY,
    ...PLACE,
    category: 'other',
    comment: PRIVATE,
    address: PRIVATE_ADDRESS,
    image_url: photo.url,
    consent: true,
  });
  created.appealId = sent.json?.appeal_id ?? null;
  if (sent.json?.problem_id) created.joined = sent.json.problem_id;
  if (!check(sent.res.status === 200, 'submit answers 200', `${sent.res.status} ${sent.text}`)) {
    throw new Error('submit failed, nothing to follow');
  }
  const { code, secret } = sent.json;
  check(/^АБ-\d{4}$/.test(code ?? ''), `code ${code} looks like АБ-0001`);
  check(/^[0-9a-f-]{36}$/.test(secret ?? ''), 'secret is a uuid');
  check(!sent.json.problem_id, 'the test appeal joined no real problem', sent.json.problem_id);
  if (created.joined) throw new Error('joined a real problem: stop before touching it');
  const { data: fresh, error: freshError } = await admin
    .from('voice_appeals')
    .select('problem_id')
    .eq('id', created.appealId)
    .single();
  if (freshError) throw new Error(`appeal read: ${freshError.message}`);
  if (!check(!fresh.problem_id, 'in the database too, no problem yet', fresh.problem_id)) {
    throw new Error('joined a real problem: stop before touching it (cleanup detaches it)');
  }

  console.log('\n2. Status');
  const full = await call('GET', ticketPath(code, `?s=${secret}`));
  check(full.res.status === 200, 'with the secret: 200', `${full.res.status} ${full.text}`);
  check(STAGES.includes(full.json?.stage), `stage is known: ${full.json?.stage}`);
  check(full.json?.steps?.[0]?.stage === 'received', 'first step is «received»');
  check(
    leaks(full.text).length === 0,
    'no body, address, chat_id or text',
    leaks(full.text).join(),
  );
  const open = await call('GET', ticketPath(code));
  check(
    JSON.stringify(Object.keys(open.json ?? {}).sort()) ===
      JSON.stringify(['code', 'stage', 'updated_at']),
    'without the secret: only code, stage, updated_at',
    open.text,
  );
  check(leaks(open.text).length === 0, 'and nothing private', leaks(open.text).join());

  console.log('\n3. Staff close the problem');
  const { data: appeal } = await admin
    .from('voice_appeals')
    .select('topic_id,district_id,direction_id,lat,lng,photo_url')
    .eq('id', created.appealId)
    .single();
  check(appeal.photo_url === photo.url, 'the photo is kept with the appeal');
  const { data: topic } = await admin
    .from('voice_topics')
    .select('service_id')
    .eq('id', appeal.topic_id)
    .single();
  // A problem of this one appeal, hidden as demo data from staff screens.
  const { data: problem, error: problemError } = await admin
    .from('voice_problems')
    .insert({
      direction_id: appeal.direction_id,
      topic_id: appeal.topic_id,
      service_id: topic.service_id,
      district_id: appeal.district_id,
      center_lat: appeal.lat,
      center_lng: appeal.lng,
      appeal_count: 1,
      is_demo: true,
      due_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    })
    .select('id')
    .single();
  if (problemError) throw new Error(`test problem: ${problemError.message}`);
  created.problemId = problem.id;
  await admin.from('voice_appeals').update({ problem_id: problem.id }).eq('id', created.appealId);
  const grouped = await call('GET', ticketPath(code, `?s=${secret}`));
  check(
    ['grouped', 'assigned'].includes(grouped.json?.stage),
    `in a problem: ${grouped.json?.stage}`,
  );

  const resolved = await admin.rpc('voice_resolve_problem', {
    p_problem_id: problem.id,
    p_note: 'E2E: сделано',
    p_actor_role: 'service',
    p_via_demo: false,
  });
  check(!resolved.error, 'voice_resolve_problem accepted', resolved.error?.message);
  check(
    resolved.data?.notified === 0,
    'nobody notified in Telegram',
    JSON.stringify(resolved.data),
  );
  const done = await call('GET', ticketPath(code, `?s=${secret}`));
  check(done.json?.stage === 'resolved', `stage resolved: ${done.json?.stage}`);
  check(done.json?.can_confirm === true, 'can_confirm is true');
  check(leaks(done.text).length === 0, 'nothing private', leaks(done.text).join());

  console.log('\n4. The resident answers «Нет»');
  const no = await call('POST', `${ticketPath(code)}/confirm`, { s: secret, solved: false });
  check(no.res.status === 200, 'confirm answers 200', `${no.res.status} ${no.text}`);
  check(no.json?.stage === 'reopened', `stage reopened: ${no.json?.stage}`);
  const again = await call('POST', `${ticketPath(code)}/confirm`, { s: secret, solved: true });
  check(again.res.status === 409, 'second answer: 409', `${again.res.status} ${again.text}`);
  const after = await call('GET', ticketPath(code, `?s=${secret}`));
  check(after.json?.stage === 'reopened', `status shows reopened: ${after.json?.stage}`);
  check(after.json?.can_confirm === false, 'no second answer offered');
  const { data: back } = await admin
    .from('voice_problems')
    .select('status')
    .eq('id', problem.id)
    .single();
  check(back.status === 'open', 'the problem is back in work for staff');

  console.log('\n5. Конаев (КН): lookups only');
  for (const probe of ['КН-9999', 'KN9999', 'kn-0000']) {
    const r = await call('GET', ticketPath(probe));
    check(
      r.res.status === 404 && r.json?.error,
      `${probe}: clean 404`,
      `${r.res.status} ${r.text}`,
    );
  }

  if (PAUSE_DIR) {
    writeFileSync(
      join(PAUSE_DIR, 't6-state.json'),
      JSON.stringify({ origin: ORIGIN, code, secret }),
    );
    console.log(`\nPaused for the browser check: touch ${join(PAUSE_DIR, 't6-continue')}`);
    const until = Date.now() + 15 * 60000;
    while (!existsSync(join(PAUSE_DIR, 't6-continue')) && Date.now() < until) await sleep(2000);
  }
}

async function cleanup() {
  console.log('\n6. Cleanup');
  const ids = created.appealId ? [created.appealId] : [];
  // A real problem the appeal may have joined is only detached, never deleted.
  const errors = await deleteAppeals(ids, created.problemId ? [created.problemId] : []);
  let counter = null;

  const count = async (table, column, value) => {
    if (!value) return 0;
    const { count: n, error } = await admin
      .from(table)
      .select('*', { count: 'exact', head: true })
      .eq(column, value);
    if (error) throw new Error(`${table}: ${error.message}`);
    return n;
  };

  errors.push(
    ...(await runSteps([
      ['photo', async () => created.photo && (await removePhoto(created.photo))],
      [
        'counter',
        async () => {
          if (created.counter === null) return;
          counter = await restoreCounter(TERRITORY, created.counter, ids.length);
        },
      ],
      [
        'leftovers',
        async () => {
          const left = {
            public_tickets: await count('public_tickets', 'ref_id', created.appealId),
            voice_appeals: await count('voice_appeals', 'id', created.appealId),
            voice_problems: await count('voice_problems', 'id', created.problemId),
            voice_problem_updates: await count(
              'voice_problem_updates',
              'problem_id',
              created.problemId,
            ),
            automation_log: await count('automation_log', 'entity_id', created.problemId),
            notification_events: await count(
              'notification_events',
              'metadata->>problem_id',
              created.problemId,
            ),
          };
          if (created.photo) {
            const { data, error } = await admin.storage
              .from(BUCKET)
              .list('', { search: created.photo });
            if (error) throw error;
            left.photo = (data ?? []).filter((o) => o.name === created.photo).length;
          }
          console.log(`  left: ${JSON.stringify(left)}`);
          check(
            Object.values(left).every((n) => n === 0),
            'nothing of the test remains',
          );
        },
      ],
      [
        'outbox',
        async () => {
          const outbox = await outboxSince();
          console.log(`  telegram_outbox rows since start: ${outbox}`);
          check(outbox === 0, 'no Telegram message queued during the run');
        },
      ],
    ])),
  );
  if (counter) {
    console.log(`  АБ counter: ${JSON.stringify(counter)}`);
    check(counterOk(counter), `counter: ${counter.reason}`, JSON.stringify(counter));
  }
  for (const e of errors) check(false, `cleanup step failed: ${e}`);
}

try {
  await main();
} catch (error) {
  console.log(`  ✗ ${error.message}`);
  fail();
} finally {
  await cleanup().catch((error) => {
    console.log(`  ✗ cleanup failed: ${error.message}`);
    fail();
  });
}

console.log(failures() ? `\n${failures()} failed` : '\nAll live ticket checks passed');
process.exit(failures() ? 1 : 0);
