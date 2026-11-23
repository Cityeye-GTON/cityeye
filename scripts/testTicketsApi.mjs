#!/usr/bin/env node
/**
 * The resident's ticket API against a running site and the real database.
 * A ticket is issued on submit; status and confirmation are read with the secret.
 *
 * Creates 6 test appeals (and tickets and one photo) and removes all of it.
 * No Telegram message is sent: appeals in «Голос района» do not write to the bot.
 *
 * Needs a running app with the request limits off, because it submits more than
 * the 5 per 10 minutes a real resident may:
 *   ENABLE_RATE_LIMIT=false npm run dev
 *   node --env-file=.env.local scripts/testTicketsApi.mjs
 * Run: npm run test:tickets-api   (E2E_ORIGIN defaults to http://localhost:3000)
 *
 * The limits themselves (GET 60/min, confirm 10 per 10 min) are in the route
 * code and are not exercised here, since they need the limits on.
 */
import { randomBytes } from 'node:crypto';
import {
  BUCKET,
  NOBODY,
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

const ORIGIN = process.env.E2E_ORIGIN ?? 'http://localhost:3000';
const TERRITORY = 'voice-abai';
const COMMENT = `PRIVATE-TEXT-${randomBytes(4).toString('hex')}`;
const ADDRESS = `PRIVATE-ADDRESS-${randomBytes(4).toString('hex')}`;

const { check, fail, failures } = checker();
const call = caller(ORIGIN);
const leaks = (text) => leaksIn(text, [COMMENT, ADDRESS]);

const created = { appealIds: [], photo: null, counterBefore: null };

async function cleanup() {
  console.log('\nCleanup');
  const errors = [];
  errors.push(...(await deleteAppeals(created.appealIds)));
  let counter = null;
  errors.push(
    ...(await runSteps([
      ['photo', async () => created.photo && (await removePhoto(created.photo))],
      [
        'counter',
        async () => {
          if (created.counterBefore === null) return;
          counter = await restoreCounter(TERRITORY, created.counterBefore, created.appealIds.length);
        },
      ],
      [
        'leftovers',
        async () => {
          const left = {};
          if (created.appealIds.length) {
            const a = await admin
              .from('voice_appeals')
              .select('id', { count: 'exact', head: true })
              .in('id', created.appealIds);
            const t = await admin
              .from('public_tickets')
              .select('code', { count: 'exact', head: true })
              .in('ref_id', created.appealIds);
            if (a.error || t.error) throw new Error((a.error ?? t.error).message);
            left.voice_appeals = a.count;
            left.public_tickets = t.count;
          }
          if (created.photo) {
            const { data, error } = await admin.storage
              .from(BUCKET)
              .list('', { search: created.photo });
            if (error) throw error;
            left.photo = (data ?? []).filter((o) => o.name === created.photo).length;
          }
          console.log(`  left: ${JSON.stringify(left)}`);
          check(Object.values(left).every((n) => n === 0), 'nothing of the test remains');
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

async function main() {
  created.counterBefore = await readCounter(TERRITORY);

  // One tiny image for all submissions.
  const photo = await uploadTinyPhoto();
  created.photo = photo.name;
  const photoUrl = photo.url;

  const { data: any } = await admin
    .from('voice_appeals')
    .select('lat,lng')
    .not('lat', 'is', null)
    .limit(1)
    .maybeSingle();
  const base = { lat: any?.lat ?? 43.25, lng: any?.lng ?? 76.9 };
  // Far apart, so the test appeals never group into a problem for staff.
  let n = 0;
  const submit = (extra = {}) => {
    n += 1;
    return call('POST', '/api/public/reports', {
      territory: TERRITORY,
      lat: base.lat + n * 0.05,
      lng: base.lng + n * 0.05,
      category: 'other',
      comment: COMMENT,
      address: ADDRESS,
      image_url: photoUrl,
      consent: true,
      ...extra,
    });
  };
  const track = (r) => {
    if (r.json?.appeal_id) created.appealIds.push(r.json.appeal_id);
    return r;
  };

  console.log('\nSubmit');
  const first = track(await submit());
  if (first.res.status === 429) {
    throw new Error('429 on submit: start the app with ENABLE_RATE_LIMIT=false');
  }
  check(first.res.status === 200, 'submit answers 200', `${first.res.status} ${first.text}`);
  const { code, secret } = first.json ?? {};
  check(/^(АБ|КН)-\d{4}$/.test(code ?? ''), 'code looks like АБ-0001', String(code));
  check(/^[0-9a-f-]{36}$/.test(secret ?? ''), 'secret is a uuid', String(secret));
  check(first.res.headers.get('cache-control')?.includes('no-store'), 'submit is not cached');

  const trap = await submit({ website: 'http://spam.example' });
  check(trap.res.status === 200 && !trap.json?.code, 'bot trap gets no ticket');

  console.log('\nStatus without the secret');
  const open = await call('GET', ticketPath(code));
  check(open.res.status === 200, 'answers 200', `${open.res.status} ${open.text}`);
  check(
    JSON.stringify(Object.keys(open.json ?? {}).sort()) ===
      JSON.stringify(['code', 'stage', 'updated_at']),
    'only code, stage, updated_at',
    open.text,
  );
  check(
    !['service', 'photo_after', 'steps'].some((key) => key in (open.json ?? {})),
    'no service, photo_after, steps',
  );
  check(open.json?.code === code, 'same code');
  check(open.res.headers.get('cache-control')?.includes('no-store'), 'not cached');
  check(leaks(open.text).length === 0, 'no text, address or chat_id', leaks(open.text).join());

  console.log('\nStatus with the secret');
  const full = await call('GET', ticketPath(code, `?s=${secret}`));
  check(full.res.status === 200, 'answers 200', `${full.res.status} ${full.text}`);
  check(Array.isArray(full.json?.steps) && full.json.steps[0]?.stage === 'received', 'has steps');
  check(
    ['kind', 'stage', 'service', 'due_at', 'photo_after', 'can_confirm'].every(
      (key) => key in (full.json ?? {}),
    ),
    'has the full shape',
    full.text,
  );
  check(leaks(full.text).length === 0, 'no text, address or chat_id', leaks(full.text).join());
  check(full.res.headers.get('cache-control')?.includes('no-store'), 'not cached');
  const latin = code.replace('АБ', 'AB').replace('-', '').toLowerCase();
  const alias = await call('GET', ticketPath(latin, `?s=${secret}`));
  check(alias.res.status === 200 && alias.json?.code === code, 'Latin alias finds it', alias.text);
  const raw = await fetch(`${ORIGIN}/api/public/tickets/${encodeURI(code)}?s=${secret}`);
  check(raw.status === 200, 'percent-encoded Cyrillic in the path', String(raw.status));

  console.log('\nWrong or missing');
  const wrong = await call('GET', ticketPath(code, `?s=${NOBODY}`));
  check(
    wrong.res.status === 404 && wrong.json?.error,
    'wrong secret is 404',
    String(wrong.res.status),
  );
  check(
    leaks(wrong.text).length === 0 && !wrong.text.includes(code),
    'and says nothing about the ticket',
  );
  const bad = await call('GET', ticketPath(code, '?s=not-a-uuid'));
  check(bad.res.status === 404, 'secret that is not a uuid is 404', String(bad.res.status));
  const unknown = await call('GET', ticketPath('АБ-9999'));
  check(unknown.res.status === 404, 'unknown code is 404', String(unknown.res.status));
  const junk = await call('GET', ticketPath('%E0%A4%A'));
  check(junk.res.status === 404, 'broken encoding is 404', String(junk.res.status));
  const nonsense = await call('GET', ticketPath('hello'));
  check(nonsense.res.status === 404, 'not a code is 404', String(nonsense.res.status));

  console.log('\nConfirm');
  const early = await call('POST', `${ticketPath(code)}/confirm`.replace('?', ''), {
    s: secret,
    solved: true,
  });
  check(
    early.res.status === 409,
    'before it is resolved: 409',
    `${early.res.status} ${early.text}`,
  );
  check(early.res.headers.get('cache-control')?.includes('no-store'), 'not cached');
  const wrongConfirm = await call('POST', `${ticketPath(code)}/confirm`, {
    s: NOBODY,
    solved: true,
  });
  check(wrongConfirm.res.status === 404, 'wrong secret: 404', String(wrongConfirm.res.status));
  const badSecret = await call('POST', `${ticketPath(code)}/confirm`, { s: 'x', solved: true });
  check(
    badSecret.res.status === 404,
    'secret that is not a uuid: 404',
    String(badSecret.res.status),
  );
  const noAnswer = await call('POST', `${ticketPath(code)}/confirm`, { s: secret });
  check(noAnswer.res.status === 400, 'no answer: 400', String(noAnswer.res.status));
  const noBody = await call('POST', `${ticketPath(code)}/confirm`);
  check(
    noBody.res.status === 400 || noBody.res.status === 404,
    'no body is refused',
    String(noBody.res.status),
  );

  console.log('\nFive at once');
  const batch = await Promise.all([1, 2, 3, 4, 5].map(() => submit()));
  batch.forEach(track);
  const codes = batch.map((r) => r.json?.code);
  check(
    batch.every((r) => r.res.status === 200),
    'all five answer 200',
    batch.map((r) => r.res.status).join(),
  );
  check(
    codes.every((c) => /^АБ-\d{4}$/.test(c ?? '')),
    'every one has a code',
    codes.join(),
  );
  check(new Set(codes).size === 5, 'five distinct codes', codes.join());
  check(!codes.includes(code), 'none repeats the first');

  console.log('\nNo real problem touched');
  const { data: joined, error: joinedError } = await admin
    .from('voice_appeals')
    .select('id,problem_id')
    .in('id', created.appealIds);
  if (joinedError) throw new Error(`appeals read: ${joinedError.message}`);
  // The test creates no problem, so every test appeal must stay alone.
  const real = (joined ?? []).filter((a) => a.problem_id);
  if (real.length) {
    throw new Error(
      `test appeals joined real problems ${real.map((a) => a.problem_id).join()}: stop; cleanup detaches them`,
    );
  }
  check(true, 'no test appeal joined a problem');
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

console.log(failures() ? `\n${failures()} failed` : '\nAll tickets API checks passed');
process.exit(failures() ? 1 : 0);
