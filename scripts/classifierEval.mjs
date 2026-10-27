#!/usr/bin/env node
/**
 * Classifier evaluation harness.
 *
 * For each verified report, temporarily excludes it from the exemplar
 * pool, re-runs the kNN classifier against the remaining pool, and
 * compares the prediction to the gold label (`verified_type`).
 *
 * Outputs per-class precision/recall/F1, overall accuracy, fast-path hit
 * rate, and a confusion matrix. Use this before flipping
 * `CLASSIFIER_KNN_FASTPATH` or after retraining exemplars to confirm the
 * kNN head does not degrade quality.
 *
 * Modes:
 *   --limit N            : holdout size (default 200)
 *   --json               : machine-readable output (for CI)
 *   --min-acc 0.85       : exit 1 if fast-path accuracy < 0.85 (CI gate)
 *   --threshold-grid     : sweep (topSim, agreementRatio) and report
 *                          Pareto frontier of (hit_rate, accuracy)
 *
 * Required env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ALEM_EMBEDDER_API_KEY.
 */

import { createClient } from '@supabase/supabase-js';
import { getEmbedding } from '../backend/src/alemServices.js';
import { knnPredict } from '../backend/src/classifierTraining.js';

const argv = process.argv.slice(2);
const getArg = (name) => {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : null;
};
const hasFlag = (name) => argv.includes(name);

const LIMIT = Number(getArg('--limit') || 200);
const MIN_ACC = getArg('--min-acc') ? Number(getArg('--min-acc')) : null;
const JSON_OUT = hasFlag('--json');
const GRID = hasFlag('--threshold-grid');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const log = (...a) => {
  if (!JSON_OUT) console.log(...a);
};

function buildText(row) {
  return [row.comment, row.address, row.detected_issue_title, row.ai_comment]
    .filter(Boolean)
    .join(' | ')
    .trim();
}

/**
 * Score every holdout row with a single set of thresholds.
 * Returns aggregate counters; per-class + confusion only computed for the
 * default thresholds (the grid mode just wants hit_rate + accuracy).
 */
function scoreRows({ rowsWithExemplars, params, withDetails }) {
  const perClass = new Map();
  const confusion = new Map();
  let correct = 0;
  let fastPathHits = 0;
  let abstentions = 0;

  for (const { row, exemplars } of rowsWithExemplars) {
    const pred = knnPredict(exemplars, params);
    const gold = row.verified_type;

    if (pred) {
      fastPathHits += 1;
      const predType = pred.type;
      if (predType === gold) correct += 1;

      if (withDetails) {
        if (!perClass.has(gold)) perClass.set(gold, { tp: 0, fp: 0, fn: 0 });
        if (!perClass.has(predType)) perClass.set(predType, { tp: 0, fp: 0, fn: 0 });
        if (predType === gold) perClass.get(gold).tp += 1;
        else {
          perClass.get(predType).fp += 1;
          perClass.get(gold).fn += 1;
        }
        const key = `${gold}→${predType}`;
        confusion.set(key, (confusion.get(key) || 0) + 1);
      }
    } else {
      abstentions += 1;
    }
  }

  return {
    total: rowsWithExemplars.length,
    fast_path_hits: fastPathHits,
    abstentions,
    correct,
    accuracy: fastPathHits > 0 ? correct / fastPathHits : 0,
    hit_rate: rowsWithExemplars.length > 0 ? fastPathHits / rowsWithExemplars.length : 0,
    perClass,
    confusion,
  };
}

async function loadHoldout() {
  const { data, error } = await supabase
    .from('reports')
    .select('id, comment, address, detected_issue_title, ai_comment, verified_type')
    .not('verified_type', 'is', null)
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  if (error) throw new Error(`fetch failed: ${error.message}`);
  return Array.isArray(data) ? data : [];
}

/**
 * Embed every holdout row + fetch its leave-one-out neighbour pool. We do
 * this once and re-score N times in grid mode, instead of N×grid embedder
 * round trips.
 */
async function preComputeNeighbours(rows) {
  const out = [];
  for (const row of rows) {
    const text = buildText(row);
    if (!text) continue;

    let vec = null;
    try {
      vec = await getEmbedding(text);
    } catch {}
    if (!Array.isArray(vec) || vec.length === 0) continue;

    const { data: exData } = await supabase.rpc('match_classifier_exemplars', {
      query_embedding: vec,
      match_count: 9,
      min_similarity: 0.4,
    });

    const exemplars = (Array.isArray(exData) ? exData : [])
      .filter((r) => r.id !== row.id)
      .slice(0, 8)
      .map((r) => ({
        id: r.id,
        verified_type: r.verified_type,
        similarity: Number(r.similarity) || 0,
      }));

    out.push({ row, exemplars });
  }
  return out;
}

function summarizePerClass(perClass) {
  const out = {};
  for (const [cls, m] of perClass.entries()) {
    const prec = m.tp + m.fp > 0 ? m.tp / (m.tp + m.fp) : 0;
    const rec = m.tp + m.fn > 0 ? m.tp / (m.tp + m.fn) : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    out[cls] = { tp: m.tp, fp: m.fp, fn: m.fn, precision: prec, recall: rec, f1 };
  }
  return out;
}

async function main() {
  log(`[eval] limit=${LIMIT}${GRID ? ' (grid mode)' : ''}`);
  const rows = await loadHoldout();
  log(`[eval] holdout size = ${rows.length}`);
  if (rows.length === 0) {
    log('[eval] no labeled rows — run verification flow or seed verified_type first.');
    if (JSON_OUT) console.log(JSON.stringify({ holdout: 0, message: 'no labeled rows' }));
    return;
  }

  log('[eval] embedding + fetching neighbours...');
  const prepared = await preComputeNeighbours(rows);
  log(`[eval] usable rows = ${prepared.length}`);

  if (GRID) {
    const grid = [];
    for (const topSim of [0.82, 0.85, 0.88, 0.9, 0.92]) {
      for (const ratio of [0.5, 0.6, 0.7, 0.8]) {
        for (const minN of [2, 3, 4]) {
          const r = scoreRows({
            rowsWithExemplars: prepared,
            params: { topSimilarity: topSim, agreementRatio: ratio, minNeighbors: minN },
            withDetails: false,
          });
          grid.push({
            topSimilarity: topSim,
            agreementRatio: ratio,
            minNeighbors: minN,
            hit_rate: r.hit_rate,
            accuracy: r.accuracy,
            fast_path_hits: r.fast_path_hits,
            correct: r.correct,
          });
        }
      }
    }
    // Pareto: a config is dominated if some other config has both higher
    // hit_rate and >= accuracy (or vice-versa). Print the frontier.
    const pareto = grid.filter(
      (c) =>
        !grid.some(
          (o) =>
            o !== c &&
            ((o.hit_rate > c.hit_rate && o.accuracy >= c.accuracy) ||
              (o.hit_rate >= c.hit_rate && o.accuracy > c.accuracy)),
        ),
    );

    if (JSON_OUT) {
      console.log(JSON.stringify({ mode: 'grid', total: grid.length, pareto, all: grid }, null, 2));
    } else {
      console.log('\n=== threshold grid Pareto frontier ===');
      pareto
        .sort((a, b) => b.hit_rate - a.hit_rate)
        .forEach((c) =>
          console.log(
            `  topSim=${c.topSimilarity}  ratio=${c.agreementRatio}  minN=${c.minNeighbors}  ` +
              `hit=${(c.hit_rate * 100).toFixed(1)}%  acc=${(c.accuracy * 100).toFixed(1)}%`,
          ),
        );
    }
    return;
  }

  // Default mode: single threshold set, full report
  const params = { topSimilarity: 0.88, agreementRatio: 0.6, minNeighbors: 3 };
  const r = scoreRows({ rowsWithExemplars: prepared, params, withDetails: true });

  const summary = {
    holdout: rows.length,
    rows_scored: r.total,
    fast_path_hits: r.fast_path_hits,
    abstentions: r.abstentions,
    fast_path_hit_rate: r.hit_rate,
    fast_path_accuracy: r.accuracy,
    correct: r.correct,
    per_class: summarizePerClass(r.perClass),
    confusion: Object.fromEntries(r.confusion.entries()),
    params,
  };

  if (JSON_OUT) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log('\n=== classifier eval ===');
    console.log(`rows_scored:       ${r.total}`);
    console.log(`fast_path_hits:    ${r.fast_path_hits} (${(r.hit_rate * 100).toFixed(1)}%)`);
    console.log(`abstentions:       ${r.abstentions} (LLM fallback would run)`);
    console.log(
      `fast_path_acc:     ${(r.accuracy * 100).toFixed(1)}% (${r.correct}/${r.fast_path_hits})`,
    );

    console.log('\nper-class (fast path only):');
    for (const [cls, m] of Object.entries(summary.per_class)) {
      console.log(
        `  ${cls.padEnd(10)} P=${(m.precision * 100).toFixed(0)}%  R=${(m.recall * 100).toFixed(0)}%  F1=${(m.f1 * 100).toFixed(0)}%  (tp=${m.tp} fp=${m.fp} fn=${m.fn})`,
      );
    }

    console.log('\nconfusion (gold → pred: count), errors only:');
    for (const [key, count] of r.confusion.entries()) {
      const [gold, pred] = key.split('→');
      if (gold !== pred) console.log(`  ${key}: ${count}`);
    }
  }

  if (MIN_ACC != null && r.accuracy < MIN_ACC) {
    console.error(
      `\n[eval] FAIL: accuracy ${(r.accuracy * 100).toFixed(1)}% < required ${(MIN_ACC * 100).toFixed(1)}%`,
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
