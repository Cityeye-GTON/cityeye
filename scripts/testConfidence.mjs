#!/usr/bin/env node
/**
 * Unit tests for backend/src/confidence.js — calibrated confidence scorer.
 *
 * Run: node scripts/testConfidence.mjs
 */

import { computeCalibratedConfidence } from '../backend/src/confidence.js';

let passed = 0;
let failed = 0;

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
  fn();
}

// ---------- Helpers --------------------------------------------------------

const baseCtx = {
  comment: 'большая яма на проезжей части у дома 12',
  address: 'ул. Толе би 25',
  imagePresent: true,
};

function knnFastpathInput(overrides = {}) {
  return {
    classification: {
      classifier_source: 'knn_fastpath',
      classifier_meta: { top_similarity: 0.91, knn_support: 4, knn_neighbors: 5 },
      type: 'pothole',
    },
    routing: {
      aiRuleAgreement: true,
      kbCtx: {},
      routingHints: {},
      caseHistory: { count: 6, dept_agreement: 0.83 },
    },
    dedup: { duplicateLikely: false, similarCount: 0 },
    ctx: baseCtx,
    ...overrides,
  };
}

function zeroShotWeakInput(overrides = {}) {
  return {
    classification: {
      classifier_source: 'zero_shot_llm',
      classifier_meta: {},
      type: 'unknown',
    },
    routing: { aiRuleAgreement: false, kbCtx: {}, routingHints: {}, caseHistory: null },
    dedup: { duplicateLikely: false, similarCount: 0 },
    ctx: { comment: 'хз', imagePresent: false },
    ...overrides,
  };
}

// ---------- Tests ----------------------------------------------------------

group('high-signal kNN fastpath → certain', () => {
  const r = computeCalibratedConfidence(knnFastpathInput());
  assert(r.score >= 0.8, `score >= 0.80 (got ${r.score.toFixed(3)})`);
  assert(r.label === 'certain', `label === "certain" (got ${r.label})`);
  assert(!r.needs_clarification, 'no clarification needed');
  assert(r.clarification_prompt === null, 'clarification_prompt is null');
  assert(
    r.factors.some((f) => f.name === 'knn_similarity'),
    'reports knn_similarity factor',
  );
});

group('zero-shot + weak input → uncertain', () => {
  const r = computeCalibratedConfidence(zeroShotWeakInput());
  assert(r.score < 0.55, `score < 0.55 (got ${r.score.toFixed(3)})`);
  assert(r.label === 'uncertain', `label === "uncertain" (got ${r.label})`);
  assert(r.needs_clarification, 'needs_clarification === true');
  assert(
    typeof r.clarification_prompt === 'string' && r.clarification_prompt.length > 10,
    'clarification_prompt is non-empty string',
  );
  assert(
    r.factors.some((f) => f.name === 'weak_input'),
    'weak_input penalty applied',
  );
});

group('contradicts_kb → penalty + targeted clarification', () => {
  const r = computeCalibratedConfidence({
    classification: {
      classifier_source: 'few_shot_llm',
      classifier_meta: { top_similarity: 0.7 },
      type: 'pothole',
    },
    routing: {
      aiRuleAgreement: true,
      kbCtx: { primaryDepartment: 'Алматыжолы' },
      routingHints: { contradicts_kb: true, empirical_dept: 'Алматысу' },
      caseHistory: { count: 5, dept_agreement: 0.8 },
    },
    dedup: { duplicateLikely: false, similarCount: 0 },
    ctx: baseCtx,
  });
  assert(
    r.factors.some((f) => f.name === 'kb_contradiction' && f.contribution < 0),
    'kb_contradiction penalty present',
  );
  if (r.needs_clarification) {
    assert(
      /Алматыжолы|Алматысу|исполнител/i.test(r.clarification_prompt),
      'clarification mentions both depts',
    );
  }
});

group('llm_fallback penalty', () => {
  const r = computeCalibratedConfidence({
    ...zeroShotWeakInput(),
    ctx: { ...baseCtx, fallback_used: true },
  });
  assert(
    r.factors.some((f) => f.name === 'llm_fallback'),
    'llm_fallback factor present',
  );
});

group('score clipping to [0.05, 0.98]', () => {
  // pile every positive signal
  const high = computeCalibratedConfidence({
    classification: {
      classifier_source: 'knn_fastpath',
      classifier_meta: { top_similarity: 0.99, knn_support: 5, knn_neighbors: 5 },
      type: 'pothole',
    },
    routing: {
      aiRuleAgreement: true,
      routingHints: {},
      caseHistory: { count: 10, dept_agreement: 1.0 },
    },
    dedup: { duplicateLikely: true, similarCount: 5 },
    ctx: baseCtx,
  });
  assert(high.score <= 0.98, `score clipped at 0.98 (got ${high.score.toFixed(3)})`);

  // pile every negative signal
  const low = computeCalibratedConfidence({
    classification: { classifier_source: 'zero_shot_llm', classifier_meta: {}, type: 'unknown' },
    routing: { aiRuleAgreement: false, routingHints: { contradicts_kb: true } },
    dedup: { duplicateLikely: false, similarCount: 0 },
    ctx: { comment: 'a', imagePresent: false, fallback_used: true },
  });
  assert(low.score >= 0.05, `score clipped at 0.05 (got ${low.score.toFixed(3)})`);
});

group('features_snapshot is complete', () => {
  const r = computeCalibratedConfidence(knnFastpathInput());
  const f = r.features_snapshot;
  const required = [
    'source',
    'top_similarity',
    'knn_support',
    'knn_neighbors',
    'ai_rule_agreement',
    'history_count',
    'history_agreement',
    'contradicts_kb',
    'fallback_used',
    'comment_len',
    'image_present',
    'similar_count',
  ];
  for (const key of required) {
    assert(Object.prototype.hasOwnProperty.call(f, key), `features_snapshot has "${key}"`);
  }
});

group('duplicate_signal bumps confidence', () => {
  const baseInput = {
    classification: { classifier_source: 'few_shot_llm', classifier_meta: {}, type: 'pothole' },
    routing: { aiRuleAgreement: true, routingHints: {}, caseHistory: null },
    dedup: { duplicateLikely: false, similarCount: 0 },
    ctx: baseCtx,
  };
  const without = computeCalibratedConfidence(baseInput);
  const withDup = computeCalibratedConfidence({
    ...baseInput,
    dedup: { duplicateLikely: true, similarCount: 3 },
  });
  assert(
    withDup.score > without.score,
    `dup case scores higher (${withDup.score.toFixed(3)} > ${without.score.toFixed(3)})`,
  );
  assert(
    withDup.factors.some((f) => f.name === 'duplicate_signal'),
    'duplicate_signal factor reported',
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
