/**
 * Case-based reasoning layer.
 *
 * For every new incoming report, we retrieve the K most similar historical
 * *resolved* cases of the same type via pgvector kNN (RPC
 * `match_resolved_cases`), and compute empirical signals:
 *
 *   - median / p75 hours-to-close  → empirical SLA
 *   - mode of `responsible_dept`   → empirical owner
 *   - agreement ratio on owner     → confidence of the empirical signal
 *
 * These are surfaced to `stepRoute` which decides whether to:
 *   a) Trust the KB normative owner (low history / low agreement), or
 *   b) Escalate a warning when history contradicts the KB, or
 *   c) Boost priority when history says this case-class is chronically slow.
 *
 * All reads are fail-soft: if Supabase / RPC / embedding is unavailable,
 * we return empty summaries so the pipeline degrades gracefully.
 *
 * Feature flag: CASE_MEMORY_ENABLED (default on).
 */

export function caseMemoryEnabled() {
  const raw = String(process.env.CASE_MEMORY_ENABLED ?? 'true')
    .trim()
    .toLowerCase();
  return raw !== 'false' && raw !== '0';
}

/**
 * Fetch similar historical resolved cases via the `match_resolved_cases` RPC.
 *
 * @param {object}   opts
 * @param {object}   opts.supabase
 * @param {number[]} opts.embedding
 * @param {string}   opts.type              filter to same type (or null for any)
 * @param {number}   [opts.topK=5]
 * @param {number}   [opts.minSimilarity=0.60]
 * @returns {Promise<Array<object>>}
 */
export async function fetchSimilarResolvedCases({
  supabase,
  embedding,
  type,
  topK = 5,
  minSimilarity = 0.6,
}) {
  if (!supabase || !Array.isArray(embedding) || embedding.length === 0) return [];
  if (!type) return [];

  try {
    const { data, error } = await supabase.rpc('match_resolved_cases', {
      query_embedding: embedding,
      filter_type: type,
      match_count: topK,
      min_similarity: minSimilarity,
    });

    if (error) {
      console.warn('[caseMemory] RPC error:', error.message);
      return [];
    }
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[caseMemory] fetch failed:', err.message);
    return [];
  }
}

/* ------------------------------------------------------------------ */
/*  Aggregations                                                       */
/* ------------------------------------------------------------------ */

function median(nums) {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(nums, p) {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function modeWithAgreement(values) {
  const cleaned = values.map((v) => (v == null ? null : String(v).trim())).filter(Boolean);
  if (cleaned.length === 0) return { value: null, agreement: 0, total: 0 };

  const counts = new Map();
  for (const v of cleaned) counts.set(v, (counts.get(v) || 0) + 1);

  let bestValue = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) {
      bestCount = c;
      bestValue = v;
    }
  }
  return {
    value: bestValue,
    agreement: bestCount / cleaned.length,
    total: cleaned.length,
  };
}

/**
 * Summarise a bundle of similar resolved cases.
 *
 * @param {Array<object>} cases rows from `match_resolved_cases`
 * @returns {{
 *   count: number,
 *   median_hours: number|null,
 *   p75_hours: number|null,
 *   top_similarity: number|null,
 *   dept_mode: string|null,
 *   dept_agreement: number,
 *   org_mode: string|null,
 *   org_agreement: number,
 *   examples: Array<{id, address, hours, dept, similarity}>,
 * }}
 */
export function summarizeCaseHistory(cases) {
  const rows = Array.isArray(cases) ? cases : [];
  const count = rows.length;

  if (count === 0) {
    return {
      count: 0,
      median_hours: null,
      p75_hours: null,
      top_similarity: null,
      dept_mode: null,
      dept_agreement: 0,
      org_mode: null,
      org_agreement: 0,
      examples: [],
    };
  }

  const hours = rows
    .map((r) => Number(r.hours_to_close))
    .filter((h) => Number.isFinite(h) && h >= 0 && h <= 24 * 90); // ignore >90d outliers

  const dept = modeWithAgreement(rows.map((r) => r.responsible_dept));
  const org = modeWithAgreement(rows.map((r) => r.assigned_org_name));
  const topSim = rows.reduce((m, r) => Math.max(m, Number(r.similarity) || 0), 0);

  const examples = rows.slice(0, 3).map((r) => ({
    id: r.id,
    address: r.address || null,
    hours: Number(r.hours_to_close) || null,
    dept: r.responsible_dept || null,
    similarity: Number(r.similarity) || null,
  }));

  return {
    count,
    median_hours: median(hours),
    p75_hours: percentile(hours, 75),
    top_similarity: topSim,
    dept_mode: dept.value,
    dept_agreement: dept.agreement,
    org_mode: org.value,
    org_agreement: org.agreement,
    examples,
  };
}

/**
 * Compact block for injection into the route LLM prompt. Only called when
 * history is interesting enough to influence the decision.
 */
export function formatCaseHistoryForPrompt(summary) {
  if (!summary || summary.count === 0) return '';
  const parts = [];
  parts.push(`\n--- Исторические данные (${summary.count} похожих закрытых кейсов) ---`);
  if (summary.median_hours != null) {
    parts.push(
      `Медианный фактический срок закрытия: ${summary.median_hours.toFixed(1)} ч (p75: ${summary.p75_hours?.toFixed(1) ?? '—'} ч)`,
    );
  }
  if (summary.dept_mode) {
    parts.push(
      `Фактический исполнитель: ${summary.dept_mode} (согласие ${(summary.dept_agreement * 100).toFixed(0)}%)`,
    );
  }
  if (summary.org_mode && summary.org_agreement >= 0.5) {
    parts.push(`Фактический подрядчик: ${summary.org_mode}`);
  }
  parts.push('--- Конец истории ---');
  return parts.join('\n');
}

/**
 * Decide how the empirical history should affect routing.
 *
 * Returns a decision payload consumed by stepRoute:
 *   - override_dept: when to replace KB normative owner with empirical closer
 *   - chronic_backlog: when median > kb_sla × 1.5 (priority boost)
 *   - contradicts_kb: empirical differs from KB strongly → prompt to LLM
 *
 * @param {object} summary output of summarizeCaseHistory
 * @param {object} kbCtx   output of buildRoutingContext
 */
export function deriveRoutingHints(summary, kbCtx) {
  const hints = {
    override_dept: false,
    chronic_backlog: false,
    contradicts_kb: false,
    empirical_dept: summary?.dept_mode || null,
    empirical_hours: summary?.median_hours ?? null,
  };

  if (!summary || summary.count < 3) return hints;

  // Override: only when agreement is high AND KB has generic fallback dept.
  // We do NOT silently overwrite a confident KB pick.
  if (summary.dept_mode && summary.dept_agreement >= 0.7 && summary.count >= 4) {
    const kbDept = String(kbCtx?.primaryDepartment || '').toLowerCase();
    const hist = summary.dept_mode.toLowerCase();
    if (!kbDept || !hist.includes(kbDept.slice(0, 6))) {
      hints.contradicts_kb = true;
    }
  }

  // Chronic backlog — actual fix time is 1.5× the normative SLA.
  if (
    summary.median_hours != null &&
    kbCtx?.slaHours &&
    summary.median_hours > kbCtx.slaHours * 1.5
  ) {
    hints.chronic_backlog = true;
  }

  return hints;
}
