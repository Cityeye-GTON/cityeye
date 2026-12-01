import { randomUUID } from 'crypto';
import { normalizeReportPayload, VALID_STATUSES } from './reportModel.js';
import { allowedCreate, allowedPatch, assertMayWorkOn, canSeeReporter } from './reportAccess.js';
import { createServerSupabaseClient, createServiceSupabaseClient } from './supabaseServer.js';
import { enqueueReportStatusChanged } from './notifications.js';
import { AI_PIPELINE_ENABLED } from './featureFlags.js';
import { getEmbedding } from '../../backend/src/alemServices.js';
import { recordCalibration } from '../../backend/src/calibrationStore.js';

const REPORT_FIELDS = [
  'id',
  'title',
  'description',
  'type',
  'category',
  'severity',
  'status',
  'address',
  'lat',
  'lng',
  'image',
  'image_url',
  'completion_image_url',
  'comment',
  'priority_score',
  'detected_issue_title',
  'ai_comment',
  'recommended_action',
  'estimated_fix_time',
  'responsible_dept',
  'risk_for',
  'duplicate_likely',
  'suggested_responsible_role',
  'confidence_label',
  'estimated_resolution_days',
  'recommendations',
  'user_email',
  'user_name',
  'reporter_role',
  'reporter_org_name',
  'responsible_role',
  'assigned_org_name',
  'contractor_org_name',
  'operator_org_name',
  'asset_type',
  'asset_owner',
  'service_zone',
  'warranty_until',
  'responsibility_mode',
  'work_order_status',
  'sla_due_at',
  'proof_status',
  'verification_score',
  'shared_case',
  'partner_comment',
  'is_demo',
  'created_at',
  'updated_at',
];

// Only signed-in staff may see who filed a report.
const PERSONAL_FIELDS = new Set(['user_email', 'user_name']);

const ANALYTICS_FIELDS = [
  'id',
  'type',
  'category',
  'severity',
  'status',
  'address',
  'lat',
  'lng',
  'priority_score',
  'responsible_role',
  'suggested_responsible_role',
  'shared_case',
  'duplicate_likely',
  'created_at',
  'updated_at',
];

const REPORT_SELECT = REPORT_FIELDS.join(',');
const PUBLIC_REPORT_SELECT = REPORT_FIELDS.filter((f) => !PERSONAL_FIELDS.has(f)).join(',');
const ANALYTICS_SELECT = ANALYTICS_FIELDS.join(',');
const CLOSED_STATUSES = ['resolved', 'verified', 'rejected'];

const MAP_FIELDS = [
  'id',
  'title',
  'description',
  'type',
  'category',
  'severity',
  'status',
  'address',
  'lat',
  'lng',
  'image',
  'image_url',
  'completion_image_url',
  'comment',
  'priority_score',
  'detected_issue_title',
  'ai_comment',
  'recommended_action',
  'estimated_fix_time',
  'responsible_dept',
  'risk_for',
  'duplicate_likely',
  'suggested_responsible_role',
  'confidence_label',
  'user_email',
  'user_name',
  'reporter_role',
  'reporter_org_name',
  'responsible_role',
  'assigned_org_name',
  'contractor_org_name',
  'shared_case',
  'created_at',
  'updated_at',
];

const FEED_FIELDS = [
  'id',
  'title',
  'description',
  'type',
  'category',
  'severity',
  'status',
  'address',
  'image',
  'image_url',
  'completion_image_url',
  'comment',
  'detected_issue_title',
  'ai_comment',
  'confidence_label',
  'user_email',
  'user_name',
  'reporter_role',
  'reporter_org_name',
  'responsible_role',
  'assigned_org_name',
  'contractor_org_name',
  'shared_case',
  'partner_comment',
  'created_at',
  'updated_at',
];

const REPORT_SELECT_PROFILES = {
  default: REPORT_SELECT,
  map: MAP_FIELDS.join(','),
  feed: FEED_FIELDS.join(','),
  gov: REPORT_SELECT,
  contractor: REPORT_SELECT,
};

function createHttpError(message, statusCode = 500) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function quotedIn(values) {
  return `(${values.map((value) => `"${value}"`).join(',')})`;
}

function sanitizeSearchTerm(value) {
  if (typeof value !== 'string') return null;
  const sanitized = value
    .trim()
    .replace(/[%(),]/g, ' ')
    .replace(/\s+/g, ' ');
  return sanitized.length > 0 ? sanitized : null;
}

function withoutPersonalFields(select) {
  return select
    .split(',')
    .filter((field) => !PERSONAL_FIELDS.has(field))
    .join(',');
}

function resolveReportSelect(view = 'default', { includePersonal = false } = {}) {
  const select = REPORT_SELECT_PROFILES[view] ?? REPORT_SELECT_PROFILES.default;
  return includePersonal ? select : withoutPersonalFields(select);
}

function buildPageResult(base) {
  return {
    ...base,
    source: 'supabase',
  };
}

function buildAnalyticsResult(base) {
  return {
    ...base,
    source: 'supabase',
  };
}

function applyListFilter(query, column, values = []) {
  if (!Array.isArray(values) || values.length === 0) return query;
  if (values.length === 1) return query.eq(column, values[0]);
  return query.in(column, values);
}

function applyTextSearch(query, value) {
  const search = sanitizeSearchTerm(value);
  if (!search) return query;

  return query.or(
    [
      `title.ilike.%${search}%`,
      `description.ilike.%${search}%`,
      `detected_issue_title.ilike.%${search}%`,
      `address.ilike.%${search}%`,
      `comment.ilike.%${search}%`,
      `type.ilike.%${search}%`,
      `category.ilike.%${search}%`,
    ].join(','),
  );
}

function applyReportFilters(query, filters = {}) {
  let next = query;
  next = applyListFilter(next, 'status', filters.statuses);
  next = applyListFilter(next, 'severity', filters.severities);
  next = applyListFilter(next, 'responsible_role', filters.responsibleRoles);

  if (typeof filters.sharedCase === 'boolean') {
    next = next.eq('shared_case', filters.sharedCase);
  }

  return applyTextSearch(next, filters.search);
}

function normalizeSupabaseError(error, fallbackMessage) {
  if (!error) return createHttpError(fallbackMessage, 500);
  return createHttpError(error.message || fallbackMessage, error.code === 'PGRST116' ? 404 : 500);
}

/** A report as this person may see it. */
function visibleTo(report, profile) {
  if (canSeeReporter(profile)) return report;
  return Object.fromEntries(Object.entries(report).filter(([key]) => !PERSONAL_FIELDS.has(key)));
}

/** The whole row, the reporter included: for the server only, never for an answer. */
async function readFullReport(supabase, id) {
  const { data, error } = await supabase
    .from('reports')
    .select(REPORT_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (error) throw normalizeSupabaseError(error, 'Failed to read report');
  return data ?? null;
}

/**
 * @param {boolean} [options.includePersonal] only after `canSeeReporter`; everyone
 *   else gets reports without the reporter's name and email.
 */
export async function readReportsPage(
  filters = {},
  { select = null, includePersonal = false } = {},
) {
  // No account reads the reporter's columns in the database, only the server.
  const supabase = includePersonal ? createServiceSupabaseClient() : createServerSupabaseClient();
  const limit = Math.max(1, Number(filters.limit) || 120);
  const offset = Math.max(0, Number(filters.offset) || 0);
  const resolvedSelect = select ?? resolveReportSelect(filters.view, { includePersonal });

  let query = supabase.from('reports').select(resolvedSelect, { count: 'exact' });

  query = applyReportFilters(query, filters)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  const { data, error, count } = await query;
  if (error) throw normalizeSupabaseError(error, 'Failed to read reports');

  const items = Array.isArray(data) ? data : [];
  return buildPageResult({
    items,
    total: Number.isFinite(count) ? count : items.length,
    limit,
    offset,
    has_more: Number.isFinite(count) ? offset + items.length < count : items.length === limit,
  });
}

async function countReports(client, filters = {}) {
  let query = client.from('reports').select('id', { head: true, count: 'exact' });

  query = applyReportFilters(query, filters);

  if (Array.isArray(filters.excludedStatuses) && filters.excludedStatuses.length > 0) {
    query = query.not('status', 'in', quotedIn(filters.excludedStatuses));
  }

  const { count, error } = await query;
  if (error) throw normalizeSupabaseError(error, 'Failed to count reports');
  return Number.isFinite(count) ? count : 0;
}

export async function readAnalyticsSource() {
  const supabase = createServerSupabaseClient();

  const [
    projectionResult,
    total,
    open,
    resolved,
    newCnt,
    inProgCnt,
    criticalCnt,
    waitingPartner,
    sharedOpen,
  ] = await Promise.all([
    supabase.from('reports').select(ANALYTICS_SELECT).order('created_at', { ascending: false }),
    countReports(supabase),
    countReports(supabase, { excludedStatuses: CLOSED_STATUSES }),
    countReports(supabase, { statuses: ['resolved', 'verified'] }),
    countReports(supabase, { statuses: ['new'] }),
    countReports(supabase, { statuses: ['triage', 'in_progress', 'waiting_partner'] }),
    countReports(supabase, { severities: ['critical'] }),
    countReports(supabase, { statuses: ['waiting_partner'] }),
    countReports(supabase, { sharedCase: true, excludedStatuses: CLOSED_STATUSES }),
  ]);

  if (projectionResult.error) {
    throw normalizeSupabaseError(projectionResult.error, 'Failed to read analytics projection');
  }

  const projectionData = Array.isArray(projectionResult.data) ? projectionResult.data : [];
  return buildAnalyticsResult({
    reports: projectionData,
    summary: {
      total,
      open,
      resolved,
      resolvedCnt: resolved,
      newCnt,
      inProgCnt,
      criticalCnt,
      waitingPartner,
      sharedOpen,
    },
  });
}

/**
 * Build the text we embed for classifier / dedup kNN. Keep this in sync
 * with `combinedText` in aiPipeline.stepInput so the same vector hits the
 * LRU cache when /api/analyze ran first.
 */
function buildEmbeddingText(report) {
  return [report.comment, report.address, report.detected_issue_title, report.ai_comment]
    .filter(Boolean)
    .join(' | ')
    .trim();
}

async function computeEmbeddingOrNull(report) {
  if (!AI_PIPELINE_ENABLED) return null;
  const text = buildEmbeddingText(report);
  if (!text) return null;
  try {
    const vec = await getEmbedding(text);
    return Array.isArray(vec) && vec.length > 0 ? vec : null;
  } catch (err) {
    console.warn('[reportRepository] embedding generation failed:', err?.message || err);
    return null;
  }
}

/**
 * Insert with embedding. If the insert fails because the `embedding`
 * column does not exist yet (migration not applied), retry without it so
 * we never block report creation on classifier infra.
 */
async function insertWithEmbeddingFallback(supabase, report, select) {
  let { data, error } = await supabase.from('reports').insert(report).select(select).single();

  if (error && /embedding/.test(error.message || '')) {
    const { embedding, ...withoutEmbedding } = report;
    void embedding;
    ({ data, error } = await supabase
      .from('reports')
      .insert(withoutEmbedding)
      .select(select)
      .single());
  }

  return { data, error };
}

/**
 * @param {object} payload what the person sent
 * @param {{ profile: object, author: object }} options `profile`: the checked
 *   account; `author`: buildReportAuthorFields(profile)
 */
export async function createReport(
  payload = {},
  { profile, author, aiPrediction = null, isDemo = false },
) {
  const normalized = normalizeReportPayload({ ...allowedCreate(payload, profile), ...author });
  const now = new Date().toISOString();
  const report = {
    id: randomUUID(),
    ...normalized,
    is_demo: isDemo,
    created_at: now,
    updated_at: now,
  };

  // Fire embedding computation before the insert so the vector travels
  // with the row. If the embedder is down we still insert the row.
  const embedding = await computeEmbeddingOrNull(report);
  if (embedding) report.embedding = embedding;

  const supabase = createServiceSupabaseClient();
  const { data, error } = await insertWithEmbeddingFallback(supabase, report, REPORT_SELECT);

  if (error) throw normalizeSupabaseError(error, 'Failed to create report');

  const saved = data ?? report;

  if (aiPrediction) {
    void recordCalibration({ supabase, reportId: saved.id, prediction: aiPrediction });
  }

  return visibleTo(saved, profile);
}

/**
 * @param {{ profile: object, demoOnly?: boolean, systemPatch?: object }} options
 *   `profile`: the checked account, which decides what part of `patch` counts.
 *   `systemPatch`: what the server itself found out (a photo check's score).
 *   The person still needs the right to work on the report.
 */
export async function updateReport(
  id,
  patch = {},
  { profile, demoOnly = false, systemPatch = null },
) {
  const supabase = createServiceSupabaseClient();
  const existing = await readFullReport(supabase, id);
  if (!existing) {
    throw createHttpError('Report not found', 404);
  }
  if (demoOnly && !existing.is_demo) {
    throw createHttpError('Demo access is limited to demo data', 403);
  }

  if (systemPatch) assertMayWorkOn({ report: existing, profile, isDemo: demoOnly });
  const allowed =
    systemPatch ?? allowedPatch({ report: existing, patch, profile, isDemo: demoOnly });

  // A new label without a new code must re-derive the code, otherwise
  // category keeps pointing at the old problem.
  const merged = { ...existing, ...allowed };
  if (allowed.type && !allowed.category) delete merged.category;

  const normalized = normalizeReportPayload(merged);
  const nextReport = {
    ...existing,
    ...normalized,
    updated_at: new Date().toISOString(),
  };

  // Who filed it never changes.
  for (const field of PERSONAL_FIELDS) delete nextReport[field];

  // Capture the classifier gold label the moment a govt/operator marks
  // the case as verified. The AI-predicted `type` stays untouched so we
  // can measure drift on the eval harness. Idempotent: we only seed
  // verified_type the first time (respects manual re-labeling later).
  const wasVerified = existing.status === 'verified';
  const isNowVerified = nextReport.status === 'verified';
  if (isNowVerified && !wasVerified && !existing.verified_type && nextReport.type) {
    nextReport.verified_type = nextReport.type;
    nextReport.verified_at = new Date().toISOString();
  }

  let { data, error } = await supabase
    .from('reports')
    .update(nextReport)
    .eq('id', id)
    .select(REPORT_SELECT)
    .single();

  // If the DB doesn't have the classifier columns yet, retry without them.
  if (error && /verified_type|verified_at/.test(error.message || '')) {
    const { verified_type, verified_at, ...without } = nextReport;
    void verified_type;
    void verified_at;
    ({ data, error } = await supabase
      .from('reports')
      .update(without)
      .eq('id', id)
      .select(REPORT_SELECT)
      .single());
  }

  if (error) throw normalizeSupabaseError(error, 'Failed to update report');

  const saved = data ?? nextReport;

  // Fire-and-forget: enqueue a status-change notification. Never let an
  // email-side failure block the API response.
  // A demo role, which anyone can pick, must not send email to people.
  if (!demoOnly && existing.status !== saved.status) {
    enqueueReportStatusChanged({ report: saved, previousStatus: existing.status }).catch((err) =>
      console.warn('[reportRepository] notify enqueue failed:', err?.message || err),
    );
  }

  return visibleTo(saved, profile);
}

export async function updateReportStatus(id, status, extraFields = {}, options = {}) {
  if (!VALID_STATUSES.includes(status)) {
    throw createHttpError(`status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
  }

  return updateReport(id, { ...extraFields, status }, options);
}
