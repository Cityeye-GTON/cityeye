/**
 * Who may do what with a report. The database no longer lets accounts write
 * reports directly, so these rules are the only gate: keep them free of I/O and
 * covered by scripts/testReportAccess.mjs.
 */

// Who filed a report never changes after it is filed.
const IDENTITY_FIELDS = new Set(['user_email', 'user_name', 'reporter_role', 'reporter_org_name']);

// What a contractor may change in work assigned to it. Not here on purpose:
// the assignment itself, severity, deadlines and the verification result.
const CONTRACTOR_FIELDS = new Set([
  'status',
  'work_order_status',
  'responsibility_mode',
  'proof_status',
  'completion_image_url',
  'partner_comment',
]);
const CONTRACTOR_STATUSES = new Set(['in_progress', 'waiting_partner', 'resolved']);

// Results of work or of the staff's decision: nobody sets them when filing.
const NOT_ON_CREATE = [
  'status',
  'completion_image_url',
  'verification_score',
  'partner_comment',
  'sla_due_at',
];
// A resident cannot give work to a company.
const ASSIGNMENT_FIELDS = [
  'responsible_role',
  'assigned_org_name',
  'contractor_org_name',
  'operator_org_name',
  'responsibility_mode',
  'work_order_status',
  'proof_status',
  'shared_case',
];

function forbidden(message) {
  const error = new Error(message);
  error.statusCode = 403;
  return error;
}

function orgKey(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

/**
 * Only the akimat sees who filed a report, and only with a real account: anyone
 * can pick a demo role, and those profiles have no id.
 */
export function canSeeReporter(profile) {
  return (
    Boolean(profile?.id) &&
    profile.role === 'government' &&
    (profile.status ?? 'active') === 'active'
  );
}

/**
 * Is the report this company's work? Only `organization_name` counts: it is set
 * by an administrator, while people can edit `name` and `full_name` themselves.
 */
export function isAssignedTo(report, profile) {
  const org = orgKey(profile?.organization_name);
  if (!org) return false;
  return org === orgKey(report?.assigned_org_name) || org === orgKey(report?.contractor_org_name);
}

/** Throws 403 unless this person works on this report. */
export function assertMayWorkOn({ report, profile, isDemo = false }) {
  if (profile?.role === 'government') return;
  if (profile?.role !== 'business') throw forbidden('Недостаточно прав');
  // Demo roles are limited to demo rows by the caller.
  if (!isDemo && !isAssignedTo(report, profile)) {
    throw forbidden('Это обращение назначено другой организации');
  }
}

/**
 * The part of a change this person may make. Throws 403 when none of it is
 * theirs to make.
 */
export function allowedPatch({ report, patch, profile, isDemo = false }) {
  assertMayWorkOn({ report, profile, isDemo });
  const entries = Object.entries(patch ?? {}).filter(([key]) => !IDENTITY_FIELDS.has(key));
  if (profile.role === 'government') return Object.fromEntries(entries);

  const allowed = entries.filter(([key]) => CONTRACTOR_FIELDS.has(key));
  // A contractor may ask for joint work, but not take the work or give it away.
  if (patch?.shared_case === true || patch?.responsible_role === 'shared') {
    allowed.push(['shared_case', true], ['responsible_role', 'shared']);
  }
  const result = Object.fromEntries(allowed);
  if (
    result.status != null &&
    !CONTRACTOR_STATUSES.has(String(result.status).trim().toLowerCase())
  ) {
    throw forbidden('Этот статус может поставить только акимат');
  }
  if (Object.keys(result).length === 0) throw forbidden('Эти поля может менять только акимат');
  return result;
}

/** What a person may set when filing a report. */
export function allowedCreate(payload, profile) {
  const result = { ...payload };
  if (profile?.role === 'government') return result;
  for (const field of NOT_ON_CREATE) delete result[field];

  if (profile?.role !== 'business') {
    for (const field of ASSIGNMENT_FIELDS) delete result[field];
  } else {
    // A company can only file work for itself.
    const org = profile.organization_name || null;
    result.assigned_org_name = org;
    result.contractor_org_name = org;
  }
  return result;
}
