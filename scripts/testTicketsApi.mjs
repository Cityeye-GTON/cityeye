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
import { createClient } from '@supabase/supabase-js';

const ORIGIN = (process.env.E2E_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
const TERRITORY = 'voice-abai';
const BUCKET = 'reports-images';
const NOBODY = '00000000-0000-4000-8000-000000000000';
const COMMENT = `PRIVATE-TEXT-${randomBytes(4).toString('hex')}`;
const ADDRESS = `PRIVATE-ADDRESS-${randomBytes(4).toString('hex')}`;

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let failed = 0;
function check(ok, label, extra = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` ${extra}`}`);
  if (!ok) failed += 1;
}

async function call(method, path, body) {
  const res = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { res, text, json };
}

const ticketPath = (code, query = '') => `/api/public/tickets/${encodeURIComponent(code)}${query}`;
const FORBIDDEN = ['body', 'address', 'chat_id'];
const leaks = (text) =>
  [...FORBIDDEN.map((key) => `"${key}"`), COMMENT, ADDRESS].filter((needle) =>
    text.includes(needle),
  );

const created = { appealIds: [], photo: null, counterBefore: null };

async function cleanup() {
  const ids = created.appealIds;
  if (ids.length) {
    const { data: appeals } = await admin.from('voice_appeals').select('problem_id').in('id', ids);
    const problemIds = [...new Set((appeals ?? []).map((a) => a.problem_id).filter(Boolean))];
    await admin.from('public_tickets').delete().in('ref_id', ids);
    await admin.from('voice_appeals').delete().in('id', ids);
    for (const id of problemIds) {
      await admin.from('voice_problem_updates').delete().eq('problem_id', id);
      await admin.from('automation_log').delete().eq('entity_id', id);
      await admin.from('notification_events').delete().eq('metadata->>problem_id', id);
      await admin.from('voice_problems').delete().eq('id', id);
    }
  }
  if (created.photo) await admin.storage.from(BUCKET).remove([created.photo]);
  // Give the burned numbers back, only if nobody took a number since.
  if (created.counterBefore !== null) {
    await admin
      .from('ticket_counters')
      .update({ last: created.counterBefore.last })
      .eq('territory', TERRITORY)
      .eq('last', created.counterBefore.last + created.appealIds.length);
  }
}

async function main() {
  const { data: counter } = await admin
    .from('ticket_counters')
    .select('last')
    .eq('territory', TERRITORY)
    .maybeSingle();
  created.counterBefore = { last: counter?.last ?? 0 };

  // One tiny image for all submissions.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64',
  );
  created.photo = `test-tickets-${randomBytes(4).toString('hex')}.png`;
  const up = await admin.storage
    .from(BUCKET)
    .upload(created.photo, png, { contentType: 'image/png' });
  if (up.error) throw new Error(`photo upload: ${up.error.message}`);
  const photoUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${created.photo}`;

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
}

try {
  await main();
} catch (error) {
  console.log(`  ✗ ${error.message}`);
  failed += 1;
} finally {
  await cleanup().catch((error) => {
    console.log(`  ✗ cleanup failed: ${error.message}`);
    failed += 1;
  });
}

console.log(failed ? `\n${failed} failed` : '\nAll tickets API checks passed');
process.exit(failed ? 1 : 0);
