#!/usr/bin/env node
/**
 * Move residents' old appeal photos from the public bucket to the private one,
 * without their metadata. Run only after every site runs the code that reads
 * private photos (docs/security/access-rollout.md).
 *
 *   node --env-file=.env.local scripts/migrateAppealPhotos.mjs
 *       counts only, changes nothing
 *   ... --apply
 *       copies to the private bucket and points the appeals there
 *   ... --apply --delete-public
 *       also deletes each public original nothing else uses. Can't be undone.
 *
 * Safe to run again. Prints counts and appeal ids, never texts or photo links.
 */
import { createClient } from '@supabase/supabase-js';
import { cleanPhoto, PRIVATE_BUCKET, PUBLIC_BUCKET, storePhoto } from '../lib/server/photos.js';

const apply = process.argv.includes('--apply');
const deletePublic = process.argv.includes('--delete-public');
if (deletePublic && !apply) {
  console.error('--delete-public works only together with --apply');
  process.exit(1);
}
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(1);
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Everywhere a public photo may be used. One used elsewhere is never deleted.
const USES = [
  ['voice_appeals', 'photo_url'],
  ['voice_problems', 'after_photo_url'],
  ['waste_sites', 'status_photo_url'],
  ['waste_status_reports', 'photo_url'],
  ['waste_tasks', 'before_photo_url'],
  ['waste_tasks', 'after_photo_url'],
  ['reports', 'image_url'],
  ['reports', 'completion_image_url'],
  ['telegram_outbox', 'photo_url'],
  ['telegram_sessions', 'voice_photo_url'],
];

function must({ data, error }, action) {
  if (error) throw new Error(`${action}: ${error.message}`);
  return data;
}

async function isUsed(url) {
  for (const [table, column] of USES) {
    const { count, error } = await db
      .from(table)
      .select(column, { count: 'exact', head: true })
      .eq(column, url);
    // Not sure means used: better an extra file than a lost one.
    if (error || count == null || count > 0) return true;
  }
  return false;
}

async function readPublicAppeals() {
  const rows = [];
  for (let lastId = null; ;) {
    let query = db
      .from('voice_appeals')
      .select('id,photo_url')
      .like('photo_url', `%/object/public/${PUBLIC_BUCKET}/%`)
      .order('id', { ascending: true })
      .limit(500);
    if (lastId) query = query.gt('id', lastId);
    const page = must(await query, 'read appeals');
    rows.push(...page);
    if (page.length < 500) return rows;
    lastId = page.at(-1).id;
  }
}

async function move({ id, photo_url: url }) {
  const key = url.split('/').at(-1);
  const file = must(await db.storage.from(PUBLIC_BUCKET).download(key), 'download');
  const photo = cleanPhoto(await file.arrayBuffer());
  if (!photo) return 'unsupported';

  const ref = await storePhoto(db, photo, { prefix: 'moved', isPrivate: true });
  // Only if nobody changed it meanwhile.
  const { data, error } = await db
    .from('voice_appeals')
    .update({ photo_url: ref })
    .eq('id', id)
    .eq('photo_url', url)
    .select('id');
  if (error || data.length !== 1) {
    await db.storage.from(PRIVATE_BUCKET).remove([ref.split('/').at(-1)]);
    throw new Error(error?.message ?? 'the appeal changed meanwhile');
  }

  if (!deletePublic) return 'moved';
  if (await isUsed(url)) return 'moved, the original is used elsewhere';
  must(await db.storage.from(PUBLIC_BUCKET).remove([key]), 'delete the original');
  return 'moved, the original deleted';
}

const appeals = await readPublicAppeals();
console.log(`Appeals with a public photo: ${appeals.length}`);
if (!apply) {
  console.log('Nothing changed. Add --apply to move them.');
  process.exit(0);
}

const results = {};
let failures = 0;
for (const appeal of appeals) {
  try {
    const result = await move(appeal);
    results[result] = (results[result] ?? 0) + 1;
    if (result === 'unsupported') {
      failures += 1;
      console.error(`  appeal ${appeal.id}: the format can't be cleaned (HEIC?), still public`);
    }
  } catch (error) {
    failures += 1;
    console.error(`  appeal ${appeal.id}: ${error.message}`);
  }
}
console.log(results, `problems: ${failures}`);
process.exit(failures ? 1 : 0);
