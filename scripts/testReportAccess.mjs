#!/usr/bin/env node
/** Who may change what in a report. Run: node scripts/testReportAccess.mjs */
import {
  allowedCreate,
  allowedPatch,
  assertMayWorkOn,
  canSeeReporter,
  isAssignedTo,
} from '../lib/server/reportAccess.js';

let failed = 0;
function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`);
  if (!ok) failed += 1;
}
function refused(fn) {
  try {
    fn();
    return false;
  } catch (error) {
    return error.statusCode === 403;
  }
}

const akimat = { id: 'a1', role: 'government', status: 'active' };
const contractor = { role: 'business', status: 'active', organization_name: 'ТОО Дороги' };
const citizen = { role: 'citizen', status: 'active' };
const mine = { assigned_org_name: ' тоо  дороги ' };
const other = { assigned_org_name: 'ТОО Свет' };
const patch = (report, changes, profile = contractor, isDemo = false) =>
  allowedPatch({ report, patch: changes, profile, isDemo });

check(canSeeReporter(akimat), 'the akimat sees who filed a report');
check(!canSeeReporter({ ...akimat, id: null }), 'the demo akimat does not: anyone can be it');
check(!canSeeReporter({ ...contractor, id: 'b1' }), 'a contractor does not');
check(!canSeeReporter(citizen) && !canSeeReporter(null), 'a resident or nobody does not');
check(!canSeeReporter({ ...akimat, status: 'disabled' }), 'a disabled account does not');

check(isAssignedTo(mine, contractor), 'assigned: letter case and spaces do not matter');
check(isAssignedTo({ contractor_org_name: 'ТОО Дороги' }, contractor), 'assigned as contractor');
check(!isAssignedTo(other, contractor), 'another company’s work is not assigned');
check(!isAssignedTo({}, contractor), 'unassigned work is not assigned');
check(
  !isAssignedTo(mine, { role: 'business', name: 'ТОО Дороги', full_name: 'ТОО Дороги' }),
  'a name people edit themselves gives no rights',
);
check(
  !isAssignedTo({ assigned_org_name: '' }, { role: 'business', organization_name: ' ' }),
  'two empty names do not match',
);

check(
  refused(() => patch(other, { status: 'resolved' })),
  'a contractor can’t change another company’s work',
);
check(
  refused(() => patch({}, { assigned_org_name: 'ТОО Дороги', status: 'in_progress' })),
  'a contractor can’t take unassigned work',
);
const work = patch(mine, {
  status: 'resolved',
  completion_image_url: 'u',
  assigned_org_name: 'ТОО Свет',
  contractor_org_name: 'x',
  severity: 'low',
  verification_score: 100,
  sla_due_at: 'x',
  user_email: 'x',
});
check(
  Object.keys(work).sort().join() === 'completion_image_url,status',
  'a contractor changes only work fields',
  work,
);
for (const status of ['verified', 'rejected', 'new', ' VERIFIED ']) {
  check(
    refused(() => patch(mine, { status })),
    `a contractor can’t set «${status}»`,
  );
}
check(
  refused(() => patch(mine, { severity: 'low' })),
  'nothing allowed in the change → refused, not silently ignored',
);
const shared = patch(mine, {
  shared_case: true,
  responsible_role: 'shared',
  assigned_org_name: 'x',
  work_order_status: 'blocked',
});
check(
  shared.shared_case === true &&
    shared.responsible_role === 'shared' &&
    !('assigned_org_name' in shared),
  'a contractor can ask for joint work without changing who does it',
  shared,
);
check(
  refused(() => patch(mine, { responsible_role: 'government' })),
  'a contractor can’t give its work away',
);
check(
  refused(() => patch(mine, { status: 'resolved' }, citizen)),
  'a resident can’t change reports',
);
check(
  patch(other, { status: 'resolved' }, contractor, true).status === 'resolved',
  'the demo contractor works on demo rows',
);
check(
  refused(() => assertMayWorkOn({ report: other, profile: contractor })),
  'a photo check can’t touch another company’s work either',
);

const byAkimat = patch(other, { severity: 'low', assigned_org_name: 'A', user_email: 'x' }, akimat);
check(
  byAkimat.severity === 'low' && byAkimat.assigned_org_name === 'A',
  'the akimat assigns work',
  byAkimat,
);
check(!('user_email' in byAkimat), 'nobody changes who filed a report');

const filed = allowedCreate(
  {
    comment: 'c',
    status: 'verified',
    verification_score: 100,
    completion_image_url: 'u',
    assigned_org_name: 'ТОО Свет',
    shared_case: true,
  },
  citizen,
);
check(Object.keys(filed).join() === 'comment', 'a resident files a report, not its result', filed);
const byCompany = allowedCreate(
  { comment: 'c', assigned_org_name: 'ТОО Свет', contractor_org_name: 'ТОО Свет' },
  contractor,
);
check(
  byCompany.assigned_org_name === 'ТОО Дороги' && byCompany.contractor_org_name === 'ТОО Дороги',
  'a company files work only for itself',
  byCompany,
);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
