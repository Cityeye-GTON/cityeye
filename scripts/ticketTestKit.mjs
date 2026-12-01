/**
 * Shared pieces of the ticket checks against a real database:
 * scripts/testTicketsApi.mjs (local app) and scripts/e2eTicketsLive.mjs (live site).
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (node --env-file=.env.local).
 */
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// An appeal's photo is private: it is sent as '<bucket>/<name>', not as a URL.
export const BUCKET = 'appeal-photos';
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

/** Uploads a 1×1 PNG through the Storage API. Returns its object name and reference. */
export async function uploadTinyPhoto(prefix = 'test-tickets') {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64',
  );
  const name = `${prefix}-${randomBytes(4).toString('hex')}.png`;
  const up = await admin.storage.from(BUCKET).upload(name, png, { contentType: 'image/png' });
  if (up.error) throw new Error(`photo upload: ${up.error.message}`);
  return { name, url: `${BUCKET}/${name}` };
}

/** Deletes the photo through the Storage API (never by SQL). */
export async function removePhoto(name) {
  const { error } = await admin.storage.from(BUCKET).remove([name]);
  if (error) throw new Error(`photo delete: ${error.message}`);
}

export async function readCounter(territory) {
  const { data, error } = await admin
    .from('ticket_counters')
    .select('last')
    .eq('territory', territory)
    .maybeSingle();
  if (error) throw new Error(`counter read: ${error.message}`);
  return data?.last ?? 0;
}

/**
 * Gives the burned numbers back, only if nobody took a number since.
 * Returns { restored, before, after, reason } so the caller can assert it.
 */
export async function restoreCounter(territory, before, used) {
  if (!used) {
    const after = await readCounter(territory);
    return { restored: after === before, before, after, reason: 'no numbers used' };
  }
  const { error } = await admin
    .from('ticket_counters')
    .update({ last: before })
    .eq('territory', territory)
    .eq('last', before + used);
  if (error) throw new Error(`counter restore: ${error.message}`);
  const after = await readCounter(territory);
  if (after === before) return { restored: true, before, after, reason: 'restored' };
  return {
    restored: false,
    before,
    after,
    // Someone else took a number during the run: leave the counter alone.
    reason: after > before + used ? 'someone else took a number since' : 'unexpected value',
  };
}

/** True when the counter is back, or was rightly left because someone else took a number. */
export const counterOk = (r) => r.restored || r.reason === 'someone else took a number since';

/**
 * Runs cleanup steps one by one; a failing step does not skip the rest.
 * Returns the list of error messages.
 */
export async function runSteps(steps) {
  const errors = [];
  for (const [label, fn] of steps) {
    try {
      await fn();
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  }
  return errors;
}

const must = async (label, promise) => {
  const { error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
};

/**
 * Removes test appeals and their tickets. Only the problems passed in
 * `problemIds` (made by the test itself) are deleted with their traces; any
 * other problem a test appeal joined is real: the appeal is detached from it,
 * its appeal_count goes down by one and the log row about the appeal is removed.
 * Returns the list of error messages (each step runs even if another failed).
 */
export async function deleteAppeals(ids, problemIds = []) {
  if (!ids.length && !problemIds.length) return [];
  const own = new Set(problemIds);
  let appeals = [];
  const errors = await runSteps([
    [
      'read appeals',
      async () => {
        if (!ids.length) return;
        const { data, error } = await admin
          .from('voice_appeals')
          .select('id,problem_id')
          .in('id', ids);
        if (error) throw error;
        appeals = data ?? [];
      },
    ],
  ]);

  const steps = [];
  for (const appeal of appeals) {
    if (!appeal.problem_id || own.has(appeal.problem_id)) continue;
    const real = appeal.problem_id;
    steps.push([
      `detach appeal ${appeal.id} from real problem ${real}`,
      async () => {
        await must(
          'detach',
          admin.from('voice_appeals').update({ problem_id: null }).eq('id', appeal.id),
        );
        const { data: p, error } = await admin
          .from('voice_problems')
          .select('appeal_count')
          .eq('id', real)
          .single();
        if (error) throw error;
        await must(
          'appeal_count',
          admin
            .from('voice_problems')
            .update({ appeal_count: Math.max(0, (p?.appeal_count ?? 1) - 1) })
            .eq('id', real),
        );
        await must(
          'log',
          admin
            .from('automation_log')
            .delete()
            .eq('entity_id', real)
            .eq('details->>appeal_id', appeal.id),
        );
      },
    ]);
  }
  if (ids.length) {
    steps.push([
      'tickets',
      () => must('tickets', admin.from('public_tickets').delete().in('ref_id', ids)),
    ]);
    steps.push([
      'appeals',
      () => must('appeals', admin.from('voice_appeals').delete().in('id', ids)),
    ]);
  }
  for (const id of problemIds) {
    steps.push([
      `test problem ${id}`,
      async () => {
        await must('updates', admin.from('voice_problem_updates').delete().eq('problem_id', id));
        await must('log', admin.from('automation_log').delete().eq('entity_id', id));
        await must(
          'notifications',
          admin.from('notification_events').delete().eq('metadata->>problem_id', id),
        );
        await must('problem', admin.from('voice_problems').delete().eq('id', id));
      },
    ]);
  }
  return [...errors, ...(await runSteps(steps))];
}
