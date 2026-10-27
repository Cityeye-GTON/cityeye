/**
 * Classifier training layer.
 *
 * Data flow:
 *   - Government/operator marks a report as `status='verified'` → we copy
 *     the confirmed `type` into `verified_type`. That column is the only
 *     source of gold labels the classifier trusts.
 *   - At classify time we fetch the kNN verified exemplars by embedding
 *     similarity via the `match_classifier_exemplars` Postgres RPC.
 *   - If the neighbours agree strongly, we skip the LLM (fast path).
 *     Otherwise we inject them as few-shot examples into the prompt.
 *
 * Feature flag `CLASSIFIER_EXEMPLARS_ENABLED` (default on) lets ops disable
 * the whole system if pgvector / RPC is unavailable. Everything here is
 * fail-soft — the pipeline must still classify even if the DB is offline.
 */

const VALID_TYPES = new Set([
  'road',
  'lighting',
  'waste',
  'greenery',
  'utilities',
  'parking',
  'vandal',
  'other',
]);

export function classifierExemplarsEnabled() {
  const raw = String(process.env.CLASSIFIER_EXEMPLARS_ENABLED ?? 'true')
    .trim()
    .toLowerCase();
  return raw !== 'false' && raw !== '0';
}

export function knnFastPathEnabled() {
  const raw = String(process.env.CLASSIFIER_KNN_FASTPATH ?? 'true')
    .trim()
    .toLowerCase();
  return raw !== 'false' && raw !== '0';
}

/**
 * Query the kNN exemplar RPC.
 *
 * @param {object}   opts
 * @param {object}   opts.supabase      Supabase client (service or user).
 * @param {number[]} opts.embedding     query vector.
 * @param {number}   [opts.topK=8]      max exemplars to return.
 * @param {number}   [opts.minSimilarity=0.55]
 * @returns {Promise<Array<{id:string, verified_type:string, similarity:number, comment:string, address:string, title:string}>>}
 */
export async function fetchExemplars({
  supabase,
  embedding,
  topK = 8,
  minSimilarity = 0.55,
}) {
  if (!supabase || !Array.isArray(embedding) || embedding.length === 0) {
    return [];
  }

  try {
    const { data, error } = await supabase.rpc('match_classifier_exemplars', {
      query_embedding: embedding,
      match_count: topK,
      min_similarity: minSimilarity,
    });

    if (error) {
      // RPC may not exist yet on a freshly-cloned DB — that's fine.
      console.warn('[classifierTraining] RPC error:', error.message);
      return [];
    }

    const rows = Array.isArray(data) ? data : [];
    return rows
      .filter(row => row && VALID_TYPES.has(row.verified_type))
      .map(row => ({
        id: row.id,
        verified_type: row.verified_type,
        similarity: Number(row.similarity) || 0,
        comment: row.comment || row.ai_comment || '',
        title: row.title || '',
        address: row.address || '',
      }));
  } catch (err) {
    console.warn('[classifierTraining] exemplar query failed:', err?.message || err);
    return [];
  }
}

/**
 * Majority-vote kNN prediction from a set of exemplars.
 *
 * Fast path triggers only when ALL of these hold:
 *   1. Top neighbour similarity ≥ topSimilarity
 *   2. Winner share ≥ agreementRatio
 *   3. Winner label == top neighbour's label (avoid a rare tie where the
 *      count-winner differs from the most-similar example)
 *
 * Returns null if any check fails — caller should fall back to the LLM.
 */
export function knnPredict(exemplars, {
  topSimilarity = 0.88,
  agreementRatio = 0.6,
  minNeighbors = 3,
} = {}) {
  if (!Array.isArray(exemplars) || exemplars.length < minNeighbors) return null;

  const top = exemplars[0];
  if (!top || top.similarity < topSimilarity) return null;

  const tally = new Map();
  for (const ex of exemplars) {
    if (!ex?.verified_type) continue;
    tally.set(ex.verified_type, (tally.get(ex.verified_type) || 0) + 1);
  }

  let winner = null;
  let winnerCount = 0;
  for (const [type, count] of tally.entries()) {
    if (count > winnerCount) {
      winner = type;
      winnerCount = count;
    }
  }

  if (!winner) return null;
  if (winner !== top.verified_type) return null;

  const total = exemplars.length;
  if (winnerCount / total < agreementRatio) return null;

  return {
    type: winner,
    confidence: Math.min(1, top.similarity),
    support: winnerCount,
    totalNeighbors: total,
    topSimilarity: top.similarity,
  };
}

/**
 * Build a compact few-shot block from exemplars. Kept short — injecting
 * long comments inflates the prompt and hurts latency more than accuracy.
 */
export function formatExemplarsForPrompt(exemplars, maxExamples = 5) {
  if (!Array.isArray(exemplars) || exemplars.length === 0) return '';

  const picked = exemplars.slice(0, maxExamples).map(ex => {
    const text = (ex.comment || ex.title || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 200);
    const addr = (ex.address || '').trim().slice(0, 120);
    const addrHint = addr ? ` | Адрес: "${addr}"` : '';
    const sim = ex.similarity ? ` (sim=${ex.similarity.toFixed(2)})` : '';
    return `- type="${ex.verified_type}"${sim} | "${text}"${addrHint}`;
  });

  return `\nРЕАЛЬНЫЕ ПОДТВЕРЖДЁННЫЕ КЕЙСЫ ИЗ БАЗЫ АЛМАТЫ (используй как ориентир по стилю и категоризации):\n${picked.join('\n')}\n`;
}
