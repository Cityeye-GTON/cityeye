#!/usr/bin/env node
/** Unit tests for lib/demo/showCheck.js. Run: node scripts/testDemoCheck.mjs */
import {
  decideOrphanProblem,
  decideShowCleanup,
  foldChecks,
  isFresh,
  judgeCron,
  ownPhotoKey,
  parseTicketCode,
  planChatCleanup,
  scheduleEveryMinutes,
} from '../lib/demo/showCheck.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

console.log('result folding');
const good = foldChecks([
  { name: 'сайты', ok: true },
  { name: 'база', ok: true },
]);
assert(good.ready && good.line === 'ГОТОВО' && good.problems.length === 0, 'all ok: ГОТОВО');
const bad = foldChecks([
  { name: 'сайты', ok: true },
  { name: 'база', ok: false, detail: 'не ответила за 5 с' },
  { name: 'данные', ok: false },
]);
assert(!bad.ready && bad.line === 'НЕ ГОТОВО', 'a failed step: НЕ ГОТОВО');
assert(
  bad.problems[0] === '1. база: не ответила за 5 с' && bad.problems[1] === '2. данные',
  'problems are numbered from 1, with detail',
);
const skipped = foldChecks([
  { name: 'сайты', ok: true },
  { name: 'cron', ok: false, skipped: true, detail: 'нет доступа' },
]);
assert(skipped.ready && skipped.notes.length === 1, 'a skipped step is a note, not a problem');
assert(skipped.notes[0].includes('не проверено: cron'), 'the note says «не проверено»');
assert(!foldChecks([]).problems.length && foldChecks([]).ready, 'no steps: nothing wrong');

console.log('freshness');
const now = Date.parse('2026-11-29T12:00:00Z');
assert(isFresh('2026-11-29T01:00:00Z', now, 12), '11 h old is fresh');
assert(!isFresh('2026-11-28T23:00:00Z', now, 12), '13 h old is not');
assert(!isFresh(null, now, 12) && !isFresh('x', now, 12), 'no mark is not fresh');

console.log('ticket code');
for (const input of ['АБ-0012', 'AB0012', 'ab-12', ' а б 0012 ', 'аб-12', 'AB-0012']) {
  assert(parseTicketCode(input) === 'АБ-0012', `«${input}» -> АБ-0012`);
}
assert(parseTicketCode('KN-315') === 'КН-0315', 'KN-315 -> КН-0315');
assert(parseTicketCode('KH0315') === 'КН-0315', 'KH is the look-alike of КН');
assert(parseTicketCode('АБ-12345') === 'АБ-12345', 'five digits are not padded');
for (const input of ['', 'АБ-', 'XY-0012', 'АБ-12a', 'АБ-1234567890', null, undefined, 12]) {
  assert(parseTicketCode(input) === null, `${JSON.stringify(input)} -> null`);
}

console.log('cleanup rule');
const recent = new Date(now - 3_600_000).toISOString();
const appeal = { is_demo: false, created_at: recent };
const ticket = { is_demo: false };
assert(decideShowCleanup({ appeal, ticket, now }).ok, 'a real appeal of the last hour: allowed');
assert(!decideShowCleanup({ appeal: null, ticket: null, now }).ok, 'unknown: refused');
assert(
  !decideShowCleanup({ appeal: { ...appeal, is_demo: true }, ticket, now }).ok,
  'a demo appeal: refused',
);
assert(!decideShowCleanup({ appeal, ticket: { is_demo: true }, now }).ok, 'a demo ticket: refused');
assert(
  !decideShowCleanup({
    appeal: { ...appeal, created_at: new Date(now - 25 * 3_600_000).toISOString() },
    ticket,
    now,
  }).ok,
  'older than 24 h: refused',
);

console.log('cron');
assert(
  scheduleEveryMinutes('*/5 * * * *') === 5 && scheduleEveryMinutes('* * * * *') === 1,
  'simple schedules',
);
assert(scheduleEveryMinutes('0 4 * * *') === null, 'a daily schedule is not every N minutes');
const okRow = { jobname: 'a', schedule: '*/5 * * * *', runs: 3, failed: 0 };
assert(judgeCron([okRow]).ok, 'runs and no failure: ok');
assert(!judgeCron([{ ...okRow, failed: 1 }]).ok, 'a failed run: not ok');
assert(!judgeCron([{ ...okRow, runs: 0 }]).ok, 'a 5-minute job with no run: not ok');
assert(
  judgeCron([{ jobname: 'd', schedule: '0 4 * * *', runs: 0, failed: 0 }]).ok,
  'a daily job without a run is fine',
);
assert(!judgeCron([]).ok, 'no jobs: not ok');

console.log('chat cleanup plan');
const plan = planChatCleanup([
  { chat_id: 1, other: 0 },
  { chat_id: 2, other: 2 },
]);
assert(plan.clear.join() === '1' && plan.keep.join() === '2', 'a chat with other rows is kept');

console.log('own photo');
const base = 'https://x.supabase.co';
assert(
  ownPhotoKey(`${base}/storage/v1/object/public/reports-images/tg-1.jpg`, base) === 'tg-1.jpg',
  'own bucket: key',
);
assert(
  ownPhotoKey('https://evil.example/storage/v1/object/public/reports-images/a.jpg', base) === null,
  'other host: null',
);
assert(
  ownPhotoKey(`${base}/storage/v1/object/public/other/a.jpg`, base) === null,
  'other bucket: null',
);
assert(
  ownPhotoKey(`${base}/storage/v1/object/public/reports-images/../a.jpg`, base) === null,
  'traversal: null',
);
assert(ownPhotoKey(null, base) === null, 'no photo: null');

console.log('orphan problem after a stopped run');
const nowMs = Date.parse('2026-12-06T12:00:00Z');
const orphan = {
  id: 'p1',
  is_demo: false,
  appeal_count: 1,
  created_at: '2026-12-06T10:00:00Z',
  after_photo_url: null,
};
assert(decideOrphanProblem({ problem: orphan, appealsLeft: 0, now: nowMs }).ok, 'no appeals left, real, fresh: ok');
assert(!decideOrphanProblem({ problem: orphan, appealsLeft: 1, now: nowMs }).ok, 'still has an appeal: refused');
assert(!decideOrphanProblem({ problem: { ...orphan, is_demo: true }, appealsLeft: 0, now: nowMs }).ok, 'demo problem: refused');
assert(!decideOrphanProblem({ problem: null, appealsLeft: 0, now: nowMs }).ok, 'no such problem: refused');
assert(
  !decideOrphanProblem({ problem: { ...orphan, created_at: '2026-12-04T10:00:00Z' }, appealsLeft: 0, now: nowMs }).ok,
  'older than 24 h: refused',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
