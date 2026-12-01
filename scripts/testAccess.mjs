#!/usr/bin/env node
/**
 * Who can reach what in the database, role by role, the way the Supabase API
 * would let them. Runs every migration on a throwaway Postgres: no network, no
 * live data. Run: node scripts/testAccess.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { createLocalDb, migrationFiles, runAs } from './localDb.mjs';

const CLOSE = '20261202110000_access_close.sql';
const PENDING = new URL(`../supabase/pending/${CLOSE}`, import.meta.url);
const STORAGE = 'https://dvwfjpqbnusjegwtpyau.supabase.co/storage/v1/object/public/reports-images';

let failed = 0;
function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` (${detail})`}`);
  if (!ok) failed += 1;
}
const show = (result) => JSON.stringify(result).slice(0, 160);
const denied = (result) => result.code === '42501';

const db = await createLocalDb({ until: CLOSE });
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

async function person(email, role) {
  const { id } = await one('insert into auth.users (email) values ($1) returning id', [email]);
  await db.query('insert into profiles (id, email, name, role) values ($1, $2, $2, $3)', [
    id,
    email,
    role,
  ]);
  return id;
}
const citizenId = await person('citizen@example.test', 'citizen');
const businessId = await person('business@example.test', 'business');
const governmentId = await person('government@example.test', 'government');
const inspectorId = await person('inspector@example.test', 'government');

const direction = await one("select id from directions where slug = 'waste-konaev'");
await db.query(
  "insert into direction_members (direction_id, user_id, role) values ($1, $2, 'inspector')",
  [direction.id, inspectorId],
);
const site = await one(
  "insert into waste_sites (direction_id, code, address, lat, lng) values ($1, 'T-1', 'a', 43.8, 77) returning id",
  [direction.id],
);
await db.exec(`
  insert into reports (user_email, user_name, title, type, category, is_demo)
    values ('victim@example.test', 'Victim', 'title', 'x', 'other', true);
  insert into automation_log (rule, summary, details)
    values ('test', 'summary', '{"reason": "staff only"}');
  insert into ai_pipeline_runs (total_ms) values (1);
  insert into storage.objects (bucket_id, name)
    values ('reports-images', 'real.jpg'), ('appeal-photos', 'private.jpg');
`);

const ANON = { role: 'anon' };
const SERVER = { role: 'service_role' };
const ACCOUNTS = {
  citizen: { role: 'authenticated', userId: citizenId },
  contractor: { role: 'authenticated', userId: businessId },
  government: { role: 'authenticated', userId: governmentId },
};
const OUTSIDERS = { 'no sign-in': ANON, ...ACCOUNTS };

const submit = (who, photo) =>
  runAs(db, who, "select waste_submit_status($1, 'overflowing', $2, null) as r", [site.id, photo]);
const submitAs = (who, userId, photo = `${STORAGE}/real.jpg`) =>
  runAs(db, who, "select waste_submit_status_as($1, $2, 'overflowing', $3, null) as r", [
    userId,
    site.id,
    photo,
  ]);

console.log('\nAfter step 1, what the deployed sites use still works');
{
  const old = await submit(ANON, `${STORAGE}/real.jpg`);
  check(old.rows?.[0].r.reporter_role === 'resident', 'the old call still works', show(old));
  const fresh = await submitAs(SERVER, null);
  check(fresh.rows?.[0].r.reporter_role === 'resident', 'the new one works too', show(fresh));
  for (const [name, who] of Object.entries(OUTSIDERS)) {
    const spoof = await submitAs(who, inspectorId);
    check(denied(spoof), `${name}: can't act as an inspector`, show(spoof));
  }
  const { public: isPublic } = await one(
    "select public from storage.buckets where id = 'appeal-photos'",
  );
  check(isPublic === false, 'the appeal photo bucket is private');
  for (const [name, who] of Object.entries(OUTSIDERS)) {
    const list = await runAs(
      db,
      who,
      "select name from storage.objects where bucket_id = 'appeal-photos'",
    );
    check(!list.rows?.length, `${name}: can't list private photos`, show(list));
  }
}

console.log('\nThe holes are real before step 2 (otherwise this test proves nothing)');
{
  const emails = await runAs(db, ACCOUNTS.citizen, 'select user_email from reports');
  check(emails.rows?.length === 1, 'a resident reads reporters’ emails', show(emails));
  const log = await runAs(db, ANON, 'select details from automation_log');
  check(log.rows?.length > 0, 'anyone reads the journal details', show(log));
  const fake = await submit(ANON, `${STORAGE}/no-such-file.jpg`);
  check(!fake.error, 'anyone creates a task with a photo that does not exist', show(fake));
  const wipe = await runAs(db, ANON, 'truncate ai_pipeline_runs');
  check(!wipe.error, 'anyone empties the pipeline journal', show(wipe));
}

const applied = migrationFiles().includes(CLOSE);
check(applied !== existsSync(PENDING), 'step 2 is in exactly one folder: pending or migrations');
const closeSql = readFileSync(
  applied ? new URL(`../supabase/migrations/${CLOSE}`, import.meta.url) : PENDING,
  'utf8',
);
await db.exec(closeSql);
for (const name of migrationFiles().filter((file) => file > CLOSE)) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
}

console.log('\nAfter step 2, outsiders are refused');
const REFUSED = {
  'read reporters’ emails': 'select user_email from reports',
  'read reporters’ names': 'select user_name from reports',
  'read every column of reports': 'select * from reports',
  'change reports': "update reports set title = 'x'",
  'add reports': "insert into reports (title, is_demo) values ('x', true)",
  'delete reports': 'delete from reports',
  'read the journal': 'select summary from automation_log',
  'read tasks': 'select leader_note from waste_tasks',
  'read site reports': 'select photo_url from waste_status_reports',
  'read waste sites': 'select id from waste_sites',
  'read appeals': 'select body from voice_appeals',
  'read the pipeline journal': 'select * from ai_pipeline_runs',
  'empty the pipeline journal': 'truncate ai_pipeline_runs',
  'empty the rate limits': 'truncate rate_limit_hits',
  'empty the calibration data': 'truncate ai_predictions_calibration',
  'look up akimat staff by email': "select * from check_gov_allowlist('gov@cityeye.kz')",
  'import sites': "select waste_import_sites('waste-konaev', '[]', null)",
  'review tasks': 'select waste_review_task(gen_random_uuid(), true, null, null)',
  'import sites as someone else':
    "select waste_import_sites_as(gen_random_uuid(), 'waste-konaev', '[]', null)",
  'review tasks as someone else':
    'select waste_review_task_as(gen_random_uuid(), gen_random_uuid(), true, null, null)',
  'switch to another person': 'select waste_act_as(gen_random_uuid())',
  'upload photos': "insert into storage.objects (bucket_id, name) values ('reports-images', 'x')",
  'upload private photos':
    "insert into storage.objects (bucket_id, name) values ('appeal-photos', 'x')",
};
for (const [who, caller] of Object.entries(OUTSIDERS)) {
  for (const [action, sql] of Object.entries(REFUSED)) {
    const result = await runAs(db, caller, sql);
    check(denied(result), `${who}: can't ${action}`, show(result));
  }
  const photos = await runAs(db, caller, 'select name from storage.objects');
  check(!photos.rows?.length, `${who}: can't list photos`, show(photos));
  const direct = await submit(caller, `${STORAGE}/real.jpg`);
  check(denied(direct), `${who}: can't report a site past the limits`, show(direct));
}

console.log('\nNothing else in the schema is open by accident');
{
  // Whatever is not listed here, a future migration has to close or add on purpose.
  const TABLES = {
    anon: ['directions', 'reports'],
    authenticated: ['directions', 'idempotency_keys', 'profiles', 'reports'],
  };
  const FUNCTIONS = { anon: [], authenticated: ['ensure_own_profile'] };
  for (const role of ['anon', 'authenticated']) {
    const { rows: tables } = await db.query(
      `select c.relname as name from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
         and (has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
           or has_any_column_privilege($1, c.oid, 'SELECT,INSERT,UPDATE'))
       order by 1`,
      [role],
    );
    const names = tables.map((row) => row.name).join();
    check(names === TABLES[role].join(), `${role}: only the expected tables`, names);

    const { rows: functions } = await db.query(
      `select p.proname as name from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prosecdef
         and p.prorettype <> 'trigger'::regtype and has_function_privilege($1, p.oid, 'execute')
       order by 1`,
      [role],
    );
    const open = functions.map((row) => row.name).join();
    check(open === FUNCTIONS[role].join(), `${role}: only the expected privileged functions`, open);
  }
  const { rows: unprotected } = await db.query(
    `select relname from pg_class where relnamespace = 'public'::regnamespace
       and relkind in ('r', 'p') and not relrowsecurity
       and (has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE')
         or has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE'))`,
  );
  check(unprotected.length === 0, 'no open table without RLS', show(unprotected));
}

console.log('\nAfter step 2, the product still works');
{
  for (const [who, caller] of Object.entries(OUTSIDERS)) {
    const list = await runAs(db, caller, 'select id, title, status from reports');
    check(list.rows?.length === 1, `${who}: reads public report columns`, show(list));
  }
  const own = await runAs(db, ACCOUNTS.citizen, 'select id from profiles');
  check(
    own.rows?.length === 1 && own.rows[0].id === citizenId,
    'a person reads only their profile',
  );
  const directions = await runAs(db, ANON, 'select slug from directions');
  check(directions.rows?.length > 0, 'the list of directions is public', show(directions));

  const resident = await submitAs(SERVER, null);
  check(resident.rows?.[0].r.reporter_role === 'resident', 'server: a resident', show(resident));
  const staff = await submitAs(SERVER, inspectorId);
  check(staff.rows?.[0].r.reporter_role === 'inspector', 'server: an inspector', show(staff));
  const outsider = await submitAs(SERVER, governmentId);
  check(
    outsider.rows?.[0].r.reporter_role === 'resident',
    'a government account outside the direction has no role in it',
    show(outsider),
  );
  const bot = await submit(SERVER, `${STORAGE}/real.jpg`);
  check(bot.rows?.[0].r.reporter_role === 'resident', 'the Telegram bot', show(bot));

  // The same transaction: an earlier caller must not leak into the next call.
  const twice = await runAs(
    db,
    SERVER,
    `select waste_submit_status_as($1, $2, 'full', $3, null) ->> 'reporter_role' as first,
            waste_submit_status_as(null, $2, 'full', $3, null) ->> 'reporter_role' as second`,
    [inspectorId, site.id, `${STORAGE}/real.jpg`],
  );
  check(
    twice.rows?.[0].first === 'inspector' && twice.rows[0].second === 'resident',
    'one caller’s rights don’t stay for the next',
    show(twice),
  );

  const fake = await submitAs(SERVER, null, `${STORAGE}/no-such-file.jpg`);
  check(fake.code === 'P0001', 'a photo that does not exist is refused', show(fake));
  const moved = await submitAs(SERVER, null, `${STORAGE}/private.jpg`);
  check(moved.code === 'P0001', 'a private photo can’t pass as a public one', show(moved));

  const rows = '[{"code":"T-2","address":"b","lat":43.8,"lng":77.1}]';
  const byInspector = await runAs(
    db,
    SERVER,
    "select waste_import_sites_as($1, 'waste-konaev', $2, null)",
    [inspectorId, rows],
  );
  check(!byInspector.error, 'an inspector imports sites', show(byInspector));
  const byCitizen = await runAs(
    db,
    SERVER,
    "select waste_import_sites_as($1, 'waste-konaev', $2, null)",
    [citizenId, rows],
  );
  check(denied(byCitizen), 'a resident can’t import them', show(byCitizen));
  const byNobody = await runAs(
    db,
    SERVER,
    "select waste_import_sites_as(null, 'waste-konaev', $1, 'akimat')",
    [rows],
  );
  check(Boolean(byNobody.error), 'a made-up demo role can’t either', show(byNobody));

  const emails = await runAs(db, SERVER, 'select user_email from reports');
  check(emails.rows?.length === 1, 'the server still reads reporters', show(emails));
}

console.log('\nThe live database has no AI tables: step 2 works there too');
{
  const live = await createLocalDb({ until: CLOSE });
  await live.exec('drop table ai_pipeline_runs, ai_predictions_calibration cascade');
  let error = null;
  try {
    await live.exec(`begin; ${closeSql}; commit;`);
  } catch (caught) {
    error = caught.message;
    await live.exec('rollback');
  }
  check(!error, 'it applies as one transaction', error);
  for (const role of ['anon', 'authenticated']) {
    const userId = role === 'anon' ? null : citizenId;
    for (const action of [
      'read reporters’ emails',
      'change reports',
      'read the journal',
      'read tasks',
      'empty the rate limits',
      'upload photos',
      'import sites',
    ]) {
      const result = await runAs(live, { role, userId }, REFUSED[action]);
      check(denied(result), `${role}: can't ${action}`, show(result));
    }
  }
  await live.close();
}

await db.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
