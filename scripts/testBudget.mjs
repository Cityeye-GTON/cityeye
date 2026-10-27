#!/usr/bin/env node
/**
 * Unit tests for backend/src/budget.js — time-budget enforcement helper.
 *
 * Run: node scripts/testBudget.mjs
 */

import { Budget, NO_BUDGET } from '../backend/src/budget.js';

let passed = 0,
  failed = 0;
function assert(cond, label) {
  if (cond) {
    console.log(`  \u2713 ${label}`);
    passed++;
  } else {
    console.error(`  \u2717 ${label}`);
    failed++;
  }
}
function group(name, fn) {
  console.log(`\n${name}`);
  return fn();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await group('fresh budget reports remaining ≈ total', async () => {
  const b = new Budget(1000);
  assert(b.totalMs === 1000, 'totalMs stored');
  assert(b.remaining() > 950 && b.remaining() <= 1000, `remaining ~1000 (got ${b.remaining()})`);
  assert(!b.exceeded(), 'not exceeded');
  assert(!b.exceededBy(0), 'exceededBy(0) false');
});

await group('elapsed advances over time', async () => {
  const b = new Budget(1000);
  await sleep(60);
  assert(b.elapsed() >= 50, `elapsed >= 50ms (got ${b.elapsed()})`);
  assert(b.remaining() < 1000, 'remaining shrinks');
});

await group('exceededBy honors margin', async () => {
  const b = new Budget(200);
  await sleep(100);
  // ~100ms remaining; margin 150 should trip, margin 30 should not
  assert(b.exceededBy(150), 'exceededBy(150) true when ~100ms left');
  assert(!b.exceededBy(30), 'exceededBy(30) false when ~100ms left');
});

await group('exceeded() flips after total elapsed', async () => {
  const b = new Budget(50);
  await sleep(80);
  assert(b.remaining() === 0, `remaining clamped to 0 (got ${b.remaining()})`);
  assert(b.exceeded(), 'exceeded true');
  assert(b.exceededBy(0), 'exceededBy(0) true');
});

await group('skip records skipped step with reason + elapsed', async () => {
  const b = new Budget(1000);
  await sleep(20);
  b.skip('rag', 'budget_exceeded');
  b.skip('case_history');
  assert(b.skipped.length === 2, `2 skipped (got ${b.skipped.length})`);
  assert(b.skipped[0].name === 'rag', 'first name=rag');
  assert(b.skipped[0].reason === 'budget_exceeded', 'reason recorded');
  assert(b.skipped[0].at_ms >= 10, `at_ms recorded (got ${b.skipped[0].at_ms})`);
  assert(b.skipped[1].reason === 'budget_exceeded', 'default reason applied');
});

await group('snapshot exposes shape used by recorder', async () => {
  const b = new Budget(500);
  b.skip('rag');
  const snap = b.snapshot();
  assert(snap.total_ms === 500, 'total_ms');
  assert(typeof snap.elapsed_ms === 'number', 'elapsed_ms numeric');
  assert(typeof snap.remaining_ms === 'number', 'remaining_ms numeric');
  assert(typeof snap.exceeded === 'boolean', 'exceeded boolean');
  assert(Array.isArray(snap.skipped) && snap.skipped.length === 1, 'skipped array');
  // ensure it's a copy — mutating snapshot shouldn't affect budget
  snap.skipped.push({ name: 'fake' });
  assert(b.skipped.length === 1, 'snapshot returns copy of skipped');
});

await group('NO_BUDGET sentinel never trips', async () => {
  assert(NO_BUDGET.remaining() === Infinity, 'remaining is Infinity');
  assert(NO_BUDGET.exceeded() === false, 'exceeded false');
  assert(NO_BUDGET.exceededBy(999_999) === false, 'exceededBy any margin false');
  NO_BUDGET.skip('anything'); // no-op
  const snap = NO_BUDGET.snapshot();
  assert(snap.total_ms === null, 'snapshot total_ms null');
  assert(snap.exceeded === false, 'snapshot not exceeded');
});

await group('zero/invalid total clamps to 0', async () => {
  const b = new Budget(-50);
  assert(b.totalMs === 0, 'negative clamped to 0');
  assert(b.exceeded(), 'zero budget already exceeded');
  const b2 = new Budget(NaN);
  assert(b2.totalMs === 0, 'NaN clamped to 0');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
