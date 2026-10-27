/**
 * Time budget for the triage pipeline.
 *
 * The pipeline has 7 steps and each one may stall on an upstream API. We
 * don't want a request to silently take 60 seconds — Vercel will kill the
 * function at 300s anyway, but our SLO is "p99 < 25s, return *something*".
 *
 * Usage:
 *   const budget = new Budget(25_000);
 *   if (budget.exceededBy(2_000)) skipOptionalStep();
 *   await callUpstream({ timeoutMs: budget.remaining() });
 *
 * Pattern: optional steps (RAG fetch, case history, explain LLM) check
 * `exceededBy(margin)` to bail early; mandatory steps (classify, route)
 * continue but pass `remaining()` as their per-call timeout so they
 * surface a timeout error instead of silently stalling.
 */

export class Budget {
  /**
   * @param {number} totalMs   total budget in ms
   */
  constructor(totalMs) {
    this.totalMs = Math.max(0, Number(totalMs) || 0);
    this.startedAt = Date.now();
    this.skipped = [];
  }

  elapsed() {
    return Date.now() - this.startedAt;
  }

  remaining() {
    return Math.max(0, this.totalMs - this.elapsed());
  }

  exceeded() {
    return this.remaining() === 0;
  }

  /**
   * Has the budget been exceeded, or will it be within `marginMs` ms?
   * Use for bail-out checks before starting an optional step that takes
   * roughly `marginMs` to complete.
   */
  exceededBy(marginMs = 0) {
    return this.remaining() <= marginMs;
  }

  /**
   * Mark an optional step as skipped due to budget pressure. Reported in
   * the pipeline output so callers can see what was sacrificed.
   */
  skip(name, reason = 'budget_exceeded') {
    this.skipped.push({ name, at_ms: this.elapsed(), reason });
  }

  snapshot() {
    return {
      total_ms: this.totalMs,
      elapsed_ms: this.elapsed(),
      remaining_ms: this.remaining(),
      exceeded: this.exceeded(),
      skipped: this.skipped.slice(),
    };
  }
}

/**
 * Sentinel "infinite" budget for callers that don't want enforcement.
 * `exceededBy()` always returns false.
 */
export const NO_BUDGET = {
  totalMs: Infinity,
  startedAt: Date.now(),
  skipped: [],
  elapsed: () => 0,
  remaining: () => Infinity,
  exceeded: () => false,
  exceededBy: () => false,
  skip: () => {},
  snapshot: () => ({
    total_ms: null,
    elapsed_ms: 0,
    remaining_ms: null,
    exceeded: false,
    skipped: [],
  }),
};
