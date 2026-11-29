#!/usr/bin/env node
/**
 * npm run demo:cleanup-show -- --code АБ-0012
 *
 * After the live show: removes what a resident created on stage with the
 * number `--code` (АБ-0012, AB0012, ab-12 are the same number). Only an
 * appeal that is NOT demo and was made in the last 24 hours is removed; for
 * anything else (wrong or unknown number, a demo appeal, an old one) it
 * refuses and writes nothing.
 *
 * Removes: the appeal; its problem only when no other appeal belongs to it
 * (otherwise the appeal is detached and the count lowered); the ticket;
 * subscriptions, consent, session, owner and watcher rows of the chats that
 * followed it; Telegram outbox rows of those chats created after the appeal;
 * the uploaded photo. Prints the remaining counts, all must be 0.
 *
 * Run: node --env-file=.env.local scripts/demo/cleanupShow.mjs --code АБ-0012
 */
import { decideShowCleanup, parseTicketCode } from '../../lib/demo/showCheck.js';
import { createDemoClient } from './data.mjs';
import { must, mustCount } from './limit.mjs';
import { deleteAppeals } from '../ticketTestKit.mjs';

const BUCKET = 'reports-images';

const argIndex = process.argv.indexOf('--code');
const rawCode = argIndex > -1 ? process.argv[argIndex + 1] : process.argv[2];
const code = parseTicketCode(rawCode ?? '');
if (!code) {
  console.error(
    `Отказ: «${rawCode ?? ''}» не похоже на номер обращения (например АБ-0012). Ничего не удалено.`,
  );
  process.exit(1);
}

const supabase = createDemoClient();
const ticket = (
  await must(
    supabase.from('public_tickets').select('code,kind,ref_id,is_demo,territory').eq('code', code),
    'read ticket',
  )
)[0];
const appeal =
  ticket?.kind === 'voice_appeal'
    ? (
        await must(
          supabase
            .from('voice_appeals')
            .select('id,problem_id,is_demo,created_at,photo_url')
            .eq('id', ticket.ref_id),
          'read appeal',
        )
      )[0]
    : null;
const decision = decideShowCleanup({
  appeal,
  ticket: ticket?.kind === 'voice_appeal' ? ticket : null,
  now: Date.now(),
});
if (!decision.ok) {
  console.error(`Отказ по номеру ${code}: ${decision.reason}. Ничего не удалено.`);
  process.exit(1);
}

console.log(`Удаляю то, что создано на показе по номеру ${code} (обращение ${appeal.id}).`);

// Chats that followed or own this appeal.
const chats = new Set();
for (const [table, column, value] of [
  ['ticket_subscriptions', 'code', code],
  ['voice_appeal_owners', 'appeal_id', appeal.id],
  ['voice_appeal_watchers', 'appeal_id', appeal.id],
]) {
  const rows = await must(
    supabase.from(table).select('chat_id').eq(column, value),
    `read ${table}`,
  );
  for (const row of rows) chats.add(row.chat_id);
}
const chatIds = [...chats];
const outboxSince = appeal.created_at;

for (const [table, column, value] of [
  ['ticket_subscriptions', 'code', code],
  ['voice_appeal_owners', 'appeal_id', appeal.id],
  ['voice_appeal_watchers', 'appeal_id', appeal.id],
]) {
  await must(supabase.from(table).delete().eq(column, value), `delete ${table}`);
}

// The problem is deleted only when this appeal alone made it.
let ownProblem = [];
if (appeal.problem_id) {
  const count = await mustCount(
    supabase
      .from('voice_appeals')
      .select('id', { count: 'exact', head: true })
      .eq('problem_id', appeal.problem_id),
    'count appeals of the problem',
  );
  if (count === 1) ownProblem = [appeal.problem_id];
}
const errors = await deleteAppeals([appeal.id], ownProblem);
if (errors.length) {
  console.error(`Не всё удалено: ${errors.join('; ')}`);
  process.exit(1);
}

if (chatIds.length) {
  for (const table of ['telegram_consents', 'telegram_sessions']) {
    await must(supabase.from(table).delete().in('chat_id', chatIds), `delete ${table}`);
  }
  await must(
    supabase.from('telegram_outbox').delete().in('chat_id', chatIds).gte('created_at', outboxSince),
    'delete outbox rows',
  );
}

if (appeal.photo_url) {
  const key = appeal.photo_url.split('/').pop();
  await must(supabase.storage.from(BUCKET).remove([key]), 'delete photo');
}

const remaining = {
  appeal: await mustCount(
    supabase.from('voice_appeals').select('id', { count: 'exact', head: true }).eq('id', appeal.id),
    'count appeal',
  ),
  ticket: await mustCount(
    supabase.from('public_tickets').select('code', { count: 'exact', head: true }).eq('code', code),
    'count ticket',
  ),
  subscriptions: await mustCount(
    supabase
      .from('ticket_subscriptions')
      .select('code', { count: 'exact', head: true })
      .eq('code', code),
    'count subscriptions',
  ),
  problem: ownProblem.length
    ? await mustCount(
        supabase
          .from('voice_problems')
          .select('id', { count: 'exact', head: true })
          .eq('id', ownProblem[0]),
        'count problem',
      )
    : 0,
  chat_rows: 0,
};
for (const chat of chatIds) {
  for (const table of ['telegram_consents', 'telegram_sessions']) {
    remaining.chat_rows += await mustCount(
      supabase.from(table).select('chat_id', { count: 'exact', head: true }).eq('chat_id', chat),
      `count ${table}`,
    );
  }
}
console.log(`Осталось: ${JSON.stringify(remaining)}`);
process.exit(Object.values(remaining).every((n) => n === 0) ? 0 : 1);
