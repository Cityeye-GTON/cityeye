#!/usr/bin/env node
/**
 * npm run demo:cleanup-show -- --code АБ-0012
 *
 * After the live show: removes what a resident created on stage with the
 * number `--code` (АБ-0012, AB0012, ab-12 are the same number). Only an
 * appeal of «Голос района» that is NOT demo and was made in the last 24 hours
 * is removed; for anything else (wrong or unknown number, a waste report, a
 * demo appeal, an old one) it refuses and writes nothing.
 *
 * Removes: the appeal; its problem only when no other appeal belongs to it
 * (otherwise the appeal is detached and the count lowered); owner, watcher
 * and subscription rows of the appeal; the uploaded photo (own bucket only);
 * the ticket; for an own problem also the service's «after» photo (same
 * bucket only). If a run stops after the appeal is gone, the first run's
 * printed problem id goes back as `--problem <uuid>` (deleted only if it is
 * not demo, fresh and has no appeal). For the chats that followed the appeal: consent, session and the
 * outbox rows created since the appeal, but ONLY for a chat that has no other
 * owner, watcher or subscription row (a resident with other business keeps
 * everything; such chats are listed as skipped). Outbox rows carry no link to
 * an appeal, so for a skipped chat the outbox is left untouched.
 *
 * Safe to run again with the same number after a stop halfway: every step is
 * idempotent and the ticket and subscriptions go last. Every call has the
 * 60 s limit. Prints the leftovers (all 0) and the new telegram_outbox rows
 * since the start (cleared chats' rows are deleted by design, so a count of 0
 * does not hide a new one only by chance: the delta is read at the end).
 *
 * Run: node --env-file=.env.local scripts/demo/cleanupShow.mjs --code АБ-0012
 */
import {
  decideOrphanProblem,
  decideShowCleanup,
  ownPhotoKey,
  parseTicketCode,
  planChatCleanup,
} from '../../lib/demo/showCheck.js';
import { createDemoClient } from './data.mjs';
import { must, mustCount } from './limit.mjs';
import { reportOutbox, startOutboxGuard } from './outboxGuard.mjs';

const BUCKET = 'reports-images';

const argIndex = process.argv.indexOf('--code');
const rawCode = argIndex > -1 ? process.argv[argIndex + 1] : process.argv[2];
const problemFlag = process.argv.indexOf('--problem');
const problemArg = problemFlag > -1 ? process.argv[problemFlag + 1] : null;
if (problemArg !== null && !/^[0-9a-f-]{36}$/i.test(problemArg ?? '')) {
  console.error('Отказ: --problem ждёт id проблемы (uuid). Ничего не удалено.');
  process.exit(1);
}
const code = parseTicketCode(rawCode ?? '');
if (!code) {
  console.error(
    `Отказ: «${rawCode ?? ''}» не похоже на номер обращения (например АБ-0012). Ничего не удалено.`,
  );
  process.exit(1);
}
if (code.startsWith('КН')) {
  console.error(
    `Отказ: номер площадок: уборка показа только для обращений АБ (${code}). Ничего не удалено.`,
  );
  process.exit(1);
}

const supabase = createDemoClient();
const guard = await startOutboxGuard(supabase);
const now = Date.now();
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;

const head = (table, column, value, extra = (q) => q) =>
  mustCount(
    extra(supabase.from(table).select('*', { count: 'exact', head: true }).eq(column, value)),
    `count ${table}`,
  );

const ticket = (
  await must(
    supabase.from('public_tickets').select('code,kind,ref_id,is_demo,created_at').eq('code', code),
    'read ticket',
  )
)[0];
if (ticket && ticket.kind !== 'voice_appeal') {
  console.error(`Отказ: ${code} не обращение «Голоса района». Ничего не удалено.`);
  process.exit(1);
}
let appeal =
  ticket &&
  (
    await must(
      supabase
        .from('voice_appeals')
        .select('id,problem_id,is_demo,created_at,photo_url')
        .eq('id', ticket.ref_id),
      'read appeal',
    )
  )[0];
// A re-run after a stop halfway: the appeal is gone, the ticket still names it.
const resumed = Boolean(ticket && !appeal);
if (resumed) {
  appeal = { id: ticket.ref_id, problem_id: null, is_demo: false, created_at: ticket.created_at };
}
const decision = decideShowCleanup({ appeal, ticket, now });
if (!decision.ok) {
  console.error(`Отказ по номеру ${code}: ${decision.reason}. Ничего не удалено.`);
  process.exit(1);
}
if (appeal.problem_id) {
  console.log(
    `Проблема обращения: ${appeal.problem_id}. Если запуск прервётся, повторите с тем же номером и --problem ${appeal.problem_id}.`,
  );
}
console.log(
  `Удаляю то, что создано на показе по номеру ${code} (обращение ${appeal.id})${
    resumed ? ' — повторный запуск, обращение уже удалено' : ''
  }.`,
);

// The chats that followed it, and which of them have other business.
const chatSet = new Set();
for (const [table, column, value] of [
  ['ticket_subscriptions', 'code', code],
  ['voice_appeal_owners', 'appeal_id', appeal.id],
  ['voice_appeal_watchers', 'appeal_id', appeal.id],
]) {
  for (const row of await must(
    supabase.from(table).select('chat_id').eq(column, value),
    `read ${table}`,
  )) {
    chatSet.add(row.chat_id);
  }
}
const chats = [];
for (const chat of chatSet) {
  const other =
    (await head('ticket_subscriptions', 'chat_id', chat, (q) => q.neq('code', code))) +
    (await head('voice_appeal_owners', 'chat_id', chat, (q) => q.neq('appeal_id', appeal.id))) +
    (await head('voice_appeal_watchers', 'chat_id', chat, (q) => q.neq('appeal_id', appeal.id)));
  chats.push({ chat_id: chat, other });
}
const plan = planChatCleanup(chats);
console.log(
  `Чатов: ${chats.length}; очищаю ${plan.clear.length}; пропущено (есть другие обращения): ${plan.keep.length}.`,
);
for (const chat of plan.keep)
  console.log(`  пропущен чат ${chat}: согласие, сессия и очередь не тронуты`);

// A re-run names the problem left behind: decide on it before anything is written,
// and stop without writing when it may not be removed.
let resumedProblem = null;
if (resumed && problemArg) {
  const [problem] = await must(
    supabase
      .from('voice_problems')
      .select('id,is_demo,created_at,after_photo_url,directions!inner(slug)')
      .eq('id', problemArg)
      .eq('directions.slug', 'voice-abai'),
    'read problem',
  );
  const left = await head('voice_appeals', 'problem_id', problemArg);
  const orphan = decideOrphanProblem({ problem, appealsLeft: left, now });
  if (!orphan.ok) {
    console.log(`Отказ: проблему ${problemArg} не трогаю (${orphan.reason}). Ничего не удалено.`);
    process.exit(1);
  }
  resumedProblem = problemArg;
}

// 1. Photo (own bucket only).
const photoKey = ownPhotoKey(appeal.photo_url, supabaseUrl);
if (appeal.photo_url && !photoKey) console.log('Фото не из хранилища проекта — не трогаю.');
if (photoKey) await must(supabase.storage.from(BUCKET).remove([photoKey]), 'delete photo');

// 2. Cleared chats: consent, session, outbox since the appeal.
if (plan.clear.length) {
  for (const table of ['telegram_consents', 'telegram_sessions']) {
    await must(supabase.from(table).delete().in('chat_id', plan.clear), `delete ${table}`);
  }
  await must(
    supabase
      .from('telegram_outbox')
      .delete()
      .in('chat_id', plan.clear)
      .gte('created_at', appeal.created_at),
    'delete outbox rows',
  );
}

// 3. The appeal: detach from a shared problem, or remove an own one.
let afterKey = null;
let ownProblem = null;
if (resumed && problemArg) {
  // The first run stopped after the appeal was deleted; checked above before any write.
  ownProblem = resumedProblem;
} else if (resumed && !problemArg) {
  console.log('Повторный запуск без --problem: проблему не ищу; если она осталась, укажите --problem <id>.');
}
if (!resumed && appeal.problem_id) {
  const count = await mustCount(
    supabase
      .from('voice_appeals')
      .select('id', { count: 'exact', head: true })
      .eq('problem_id', appeal.problem_id),
    'count appeals of the problem',
  );
  if (count === 1) {
    ownProblem = appeal.problem_id;
  } else {
    const real = appeal.problem_id;
    await must(
      supabase.from('voice_appeals').update({ problem_id: null }).eq('id', appeal.id),
      'detach appeal',
    );
    const [p] = await must(
      supabase.from('voice_problems').select('appeal_count').eq('id', real),
      'read problem',
    );
    await must(
      supabase
        .from('voice_problems')
        .update({ appeal_count: Math.max(0, (p?.appeal_count ?? 1) - 1) })
        .eq('id', real),
      'lower appeal_count',
    );
    await must(
      supabase
        .from('automation_log')
        .delete()
        .eq('entity_id', real)
        .eq('details->>appeal_id', appeal.id),
      'delete join log',
    );
    console.log(
      `Проблема ${real} общая: обращение отвязано, счётчик уменьшен (центр и порог не пересчитываются).`,
    );
  }
}
for (const table of ['voice_appeal_owners', 'voice_appeal_watchers']) {
  await must(supabase.from(table).delete().eq('appeal_id', appeal.id), `delete ${table}`);
}
await must(supabase.from('voice_appeals').delete().eq('id', appeal.id), 'delete appeal');
if (ownProblem) {
  const [own] = await must(
    supabase.from('voice_problems').select('after_photo_url').eq('id', ownProblem),
    'read problem photo',
  );
  afterKey = ownPhotoKey(own?.after_photo_url, supabaseUrl);
  if (own?.after_photo_url && !afterKey) console.log('Фото «после» не из хранилища проекта — не трогаю.');
  await must(
    supabase.from('voice_problem_updates').delete().eq('problem_id', ownProblem),
    'delete problem updates',
  );
  await must(
    supabase.from('automation_log').delete().eq('entity_id', ownProblem),
    'delete problem log',
  );
  await must(
    supabase.from('notification_events').delete().eq('metadata->>problem_id', ownProblem),
    'delete problem notifications',
  );
  await must(supabase.from('voice_problems').delete().eq('id', ownProblem), 'delete problem');
  if (afterKey) await must(supabase.storage.from(BUCKET).remove([afterKey]), 'delete after photo');
}

// 4. Last: subscriptions and the ticket (a re-run needs them).
await must(supabase.from('ticket_subscriptions').delete().eq('code', code), 'delete subscriptions');
await must(supabase.from('public_tickets').delete().eq('code', code), 'delete ticket');

// Leftovers.
const chatCount = async (table) =>
  plan.clear.length
    ? mustCount(
        supabase.from(table).select('*', { count: 'exact', head: true }).in('chat_id', plan.clear),
        `count ${table}`,
      )
    : 0;
const remaining = {
  appeal: await head('voice_appeals', 'id', appeal.id),
  ticket: await head('public_tickets', 'code', code),
  subscriptions: await head('ticket_subscriptions', 'code', code),
  owners: await head('voice_appeal_owners', 'appeal_id', appeal.id),
  watchers: await head('voice_appeal_watchers', 'appeal_id', appeal.id),
  problem: ownProblem ? await head('voice_problems', 'id', ownProblem) : 0,
  consent_cleared_chats: await chatCount('telegram_consents'),
  session_cleared_chats: await chatCount('telegram_sessions'),
  outbox_cleared_chats: plan.clear.length
    ? await mustCount(
        supabase
          .from('telegram_outbox')
          .select('*', { count: 'exact', head: true })
          .in('chat_id', plan.clear)
          .gte('created_at', appeal.created_at),
        'count outbox',
      )
    : 0,
  photo: 0,
  after_photo: 0,
};
if (photoKey) {
  const found = await must(
    supabase.storage.from(BUCKET).list('', { search: photoKey, limit: 5 }),
    'check photo',
  );
  remaining.photo = found.filter((file) => file.name === photoKey).length;
}
if (afterKey) {
  const found = await must(
    supabase.storage.from(BUCKET).list('', { search: afterKey, limit: 5 }),
    'check after photo',
  );
  remaining.after_photo = found.filter((file) => file.name === afterKey).length;
}
console.log(`Осталось: ${JSON.stringify(remaining)}`);
const outboxClean = reportOutbox(await guard.newRows());
process.exit(Object.values(remaining).every((n) => n === 0) && outboxClean ? 0 : 1);
