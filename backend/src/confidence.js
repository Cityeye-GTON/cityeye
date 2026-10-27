/**
 * Calibrated confidence scorer.
 *
 * Replaces the old checkmark-sum heuristic (which measured input-form
 * completeness, not model certainty) with a weighted composition of
 * *actual* uncertainty signals the pipeline already computes:
 *
 *   - classifier_source prior    (knn_fastpath > few_shot > zero_shot)
 *   - kNN top similarity          (how close to verified exemplars)
 *   - kNN neighbour agreement     (do the nearest labels agree)
 *   - KB ↔ LLM route agreement    (two independent routers converge)
 *   - case_history dept_agreement (historical closers converge)
 *   - penalties: contradicts_kb, fallback_used, very short input
 *
 * Phase 1 — rule-based priors, clipped to [0.05, 0.98]. The output is a
 * *comparable* score, not a calibrated probability. Phase 2 (later) will
 * fit isotonic regression on the `ai_predictions_calibration` table once
 * we accumulate enough (prediction, verified_correct) pairs.
 *
 * When the score falls under UNCERTAIN_THRESHOLD, we emit a targeted
 * `clarification_prompt` — the weakest factor becomes the question.
 */

const CERTAIN_THRESHOLD = 0.8;
const UNCERTAIN_THRESHOLD = 0.55;
const MIN_SCORE = 0.05;
const MAX_SCORE = 0.98;

const SOURCE_PRIOR = {
  knn_fastpath: 0.85,
  few_shot_llm: 0.7,
  zero_shot_llm: 0.55,
};

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function labelFromScore(score) {
  if (score >= CERTAIN_THRESHOLD) return 'certain';
  if (score >= UNCERTAIN_THRESHOLD) return 'probable';
  return 'uncertain';
}

/**
 * Compute calibrated confidence and factor breakdown.
 *
 * @param {object} input
 * @param {object} input.classification   from stepClassify (must have classifier_source, classifier_meta)
 * @param {object} input.routing          from stepRoute (kbCtx, routingHints, aiRuleAgreement, ragUsed)
 * @param {object} input.dedup            from stepDedup
 * @param {object} input.ctx              enrichedCtx (comment, address, imagePresent, fallback_used)
 * @returns {{
 *   score: number,
 *   label: 'certain'|'probable'|'uncertain',
 *   factors: Array<{name:string, contribution:number, reason:string}>,
 *   needs_clarification: boolean,
 *   clarification_prompt: string|null,
 *   features_snapshot: object,
 * }}
 */
export function computeCalibratedConfidence({ classification, routing, dedup, ctx }) {
  const source = classification?.classifier_source || 'zero_shot_llm';
  const basePrior = SOURCE_PRIOR[source] ?? 0.55;
  const meta = classification?.classifier_meta || {};

  const factors = [];
  let score = basePrior;

  factors.push({
    name: 'classifier_source',
    contribution: basePrior - 0.5,
    reason: `prior: ${source}`,
  });

  // kNN similarity boost: 0.60 → 0, 0.95 → +0.12
  const topSim = Number(meta.top_similarity ?? meta.knn_top_similarity ?? 0);
  if (topSim > 0) {
    const simBump = clamp((topSim - 0.6) * 0.35, 0, 0.12);
    score += simBump;
    if (simBump > 0.01) {
      factors.push({
        name: 'knn_similarity',
        contribution: simBump,
        reason: `top similarity ${(topSim * 100).toFixed(0)}%`,
      });
    }
  }

  // kNN support (neighbour agreement in fast path)
  if (meta.knn_support != null && meta.knn_neighbors) {
    const agreement = meta.knn_support / meta.knn_neighbors;
    const supportBump = clamp((agreement - 0.5) * 0.2, 0, 0.08);
    score += supportBump;
    if (supportBump > 0.01) {
      factors.push({
        name: 'knn_agreement',
        contribution: supportBump,
        reason: `${meta.knn_support}/${meta.knn_neighbors} соседей согласны`,
      });
    }
  }

  // Route agreement
  if (routing?.aiRuleAgreement) {
    score += 0.05;
    factors.push({ name: 'route_agreement', contribution: 0.05, reason: 'AI и правила согласны' });
  } else if (routing) {
    score -= 0.05;
    factors.push({
      name: 'route_disagreement',
      contribution: -0.05,
      reason: 'AI и правила расходятся',
    });
  }

  // Case history agreement
  const history = routing?.caseHistory;
  if (history && history.count >= 3) {
    const bump = clamp((history.dept_agreement - 0.5) * 0.2, -0.05, 0.1);
    score += bump;
    if (Math.abs(bump) > 0.01) {
      factors.push({
        name: 'history_agreement',
        contribution: bump,
        reason: `${history.count} истор. кейсов, согласие ${(history.dept_agreement * 100).toFixed(0)}%`,
      });
    }
  }

  // Contradicts KB → penalty
  if (routing?.routingHints?.contradicts_kb) {
    score -= 0.1;
    factors.push({
      name: 'kb_contradiction',
      contribution: -0.1,
      reason: 'история противоречит нормативу KB',
    });
  }

  // Fallback (Anthropic used instead of primary) — slightly lower trust for classify
  if (ctx?.fallback_used) {
    score -= 0.05;
    factors.push({
      name: 'llm_fallback',
      contribution: -0.05,
      reason: 'основной LLM недоступен, использован fallback',
    });
  }

  // Weak input — very short comment without photo or address
  const comment = String(ctx?.comment || '');
  if (comment.length < 10 && !ctx?.imagePresent) {
    score -= 0.08;
    factors.push({ name: 'weak_input', contribution: -0.08, reason: 'короткое описание без фото' });
  }

  // Duplicates found → +confidence (already seen this exact problem)
  if (dedup?.duplicateLikely && dedup.similarCount > 0) {
    const dupBump = clamp(dedup.similarCount * 0.02, 0, 0.06);
    score += dupBump;
    factors.push({
      name: 'duplicate_signal',
      contribution: dupBump,
      reason: `${dedup.similarCount} похожих открытых кейсов рядом`,
    });
  }

  score = clamp(score, MIN_SCORE, MAX_SCORE);
  const label = labelFromScore(score);
  const needs_clarification = score < UNCERTAIN_THRESHOLD;

  const clarification_prompt = needs_clarification
    ? buildClarificationPrompt({ factors, classification, routing, ctx })
    : null;

  const features_snapshot = {
    source,
    top_similarity: topSim || null,
    knn_support: meta.knn_support ?? null,
    knn_neighbors: meta.knn_neighbors ?? null,
    ai_rule_agreement: routing?.aiRuleAgreement ?? null,
    history_count: history?.count ?? 0,
    history_agreement: history?.dept_agreement ?? null,
    contradicts_kb: routing?.routingHints?.contradicts_kb ?? false,
    chronic_backlog: routing?.routingHints?.chronic_backlog ?? false,
    fallback_used: ctx?.fallback_used ?? false,
    comment_len: comment.length,
    image_present: !!ctx?.imagePresent,
    similar_count: dedup?.similarCount ?? 0,
  };

  return {
    score,
    label,
    factors,
    needs_clarification,
    clarification_prompt,
    features_snapshot,
  };
}

/**
 * Pick the single weakest signal and turn it into an actionable question
 * addressed to the reporter / operator.
 */
function buildClarificationPrompt({ factors, classification, routing, ctx }) {
  const penalties = factors
    .filter((f) => f.contribution < 0)
    .sort((a, b) => a.contribution - b.contribution);
  const worst = penalties[0];

  if (worst?.name === 'weak_input') {
    return 'Добавьте фотографию или более подробное описание — без этого AI не может точно определить проблему.';
  }
  if (worst?.name === 'kb_contradiction') {
    const emp = routing?.routingHints?.empirical_dept || 'другой исполнитель';
    const kb = routing?.kbCtx?.primaryDepartment || 'норматив';
    return `Норматив назначает «${kb}», но похожие кейсы обычно закрывает «${emp}». Подтвердите исполнителя вручную.`;
  }
  if (worst?.name === 'route_disagreement') {
    return 'AI и правила маршрутизации дали разные ответы — требуется ручная проверка маршрута.';
  }
  if (worst?.name === 'llm_fallback') {
    return 'Основной AI недоступен, классификация на резервной модели — перепроверьте тип и severity.';
  }

  // Default uncertainty: weak classifier signal
  const t = classification?.type || 'проблема';
  return `AI не уверен в классификации (${t}). Уточните тип проблемы или добавьте фото для повышения точности.`;
}

export const CONFIDENCE_LABEL_LEGACY = {
  certain: 'high',
  probable: 'medium',
  uncertain: 'low',
};
