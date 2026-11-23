/**
 * Shared pieces of the ticket checks against a real database:
 * scripts/testTicketsApi.mjs (local app) and scripts/e2eTicketsLive.mjs (live site).
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (node --env-file=.env.local).
 */
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const BUCKET = 'reports-images';
export const NOBODY = '00000000-0000-4000-8000-000000000000';
const FORBIDDEN = ['body', 'address', 'chat_id'];

export const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/** A ✓/✗ line per check; `failures()` is how many failed. */
export function checker() {
  let failed = 0;
  const check = (ok, label, extra = '') => {
    console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` ${extra}`}`);
    if (!ok) failed += 1;
    return ok;
  };
  return { check, fail: () => (failed += 1), failures: () => failed };
}

/** A JSON call to the site; `json` is null when the answer is not JSON. */
export function caller(origin) {
  const base = origin.replace(/\/$/, '');
  return async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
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
  };
}

export const ticketPath = (code, query = '') =>
  `/api/public/tickets/${encodeURIComponent(code)}${query}`;

/** Forbidden keys and the given private strings found in an answer. */
export const leaksIn = (text, privateStrings = []) =>
  [...FORBIDDEN.map((key) => `"${key}"`), ...privateStrings].filter((needle) =>
    text.includes(needle),
  );

/** Uploads a 1×1 PNG through the Storage API. Returns its object name and public URL. */
export async function uploadTinyPhoto(prefix = 'test-tickets') {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64',
  );
  const name = `${prefix}-${randomBytes(4).toString('hex')}.png`;
  const up = await admin.storage.from(BUCKET).upload(name, png, { contentType: 'image/png' });
  if (up.error) throw new Error(`photo upload: ${up.error.message}`);
  return { name, url: `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${name}` };
}

/** Deletes the photo through the Storage API (never by SQL). */
export async function removePhoto(name) {
  const { error } = await admin.storage.from(BUCKET).remove([name]);
  if (error) throw new Error(`photo delete: ${error.message}`);
}

export async function readCounter(territory) {
  const { data } = await admin
    .from('ticket_counters')
    .select('last')
    .eq('territory', territory)
    .maybeSingle();
  return data?.last ?? 0;
}

/** Gives the burned numbers back, only if nobody took a number since. */
export async function restoreCounter(territory, before, used) {
  if (!used) return;
  await admin
    .from('ticket_counters')
    .update({ last: before })
    .eq('territory', territory)
    .eq('last', before + used);
}

/** Removes test appeals, their tickets, and the problems they formed with their traces. */
export async function deleteAppeals(ids, problemIds = []) {
  if (!ids.length) return;
  const { data: appeals } = await admin.from('voice_appeals').select('problem_id').in('id', ids);
  const problems = [
    ...new Set([...problemIds, ...(appeals ?? []).map((a) => a.problem_id).filter(Boolean)]),
  ];
  await admin.from('public_tickets').delete().in('ref_id', ids);
  await admin.from('voice_appeals').delete().in('id', ids);
  for (const id of problems) {
    await admin.from('voice_problem_updates').delete().eq('problem_id', id);
    await admin.from('automation_log').delete().eq('entity_id', id);
    await admin.from('notification_events').delete().eq('metadata->>problem_id', id);
    await admin.from('voice_problems').delete().eq('id', id);
  }
}
