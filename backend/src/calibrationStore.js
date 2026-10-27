/**
 * Persists triage predictions for offline calibration analysis.
 *
 * One row per triaged report. The `was_correct` column is filled later by
 * a Postgres trigger when a verifier sets `verified_type` on the report.
 *
 * Fail-soft: if the table is missing (migration not applied) or the insert
 * fails for any reason, we log and move on — calibration is observability,
 * not a hard dependency of the report-creation path.
 */

export async function recordCalibration({ supabase, reportId, prediction }) {
  if (!supabase || !reportId || !prediction) return;
  const { confidence, classification } = prediction;
  if (!confidence || !confidence.features_snapshot) return;
  const predictedType = classification?.type ?? prediction.type ?? null;

  try {
    const { error } = await supabase
      .from('ai_predictions_calibration')
      .insert({
        report_id: reportId,
        predicted_score: confidence.score,
        predicted_label: confidence.label,
        predicted_type: predictedType,
        features: confidence.features_snapshot,
      });
    if (error && !/ai_predictions_calibration|relation .* does not exist/i.test(error.message || '')) {
      console.warn('[calibrationStore] insert failed:', error.message);
    }
  } catch (err) {
    console.warn('[calibrationStore] insert threw:', err?.message || err);
  }
}
