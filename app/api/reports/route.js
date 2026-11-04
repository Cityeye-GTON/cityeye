import { NextResponse } from 'next/server';
import { createReport, readReportsPage } from '../../../lib/server/reportRepository.js';
import {
  assertManagedRole,
  assertReportCreator,
  buildReportAuthorFields,
  getBearerToken,
  requireAuthenticatedRequest,
} from '../../../lib/server/requestAuth.js';
import {
  parseReportListParams,
  validateCreateReportPayload,
} from '../../../lib/server/reportValidation.js';
import { toAppError } from '../../../lib/server/errors.js';
import { captureError, withRouteInstrumentation } from '../../../lib/server/observability.js';
import {
  getIdempotencyKey,
  lookupIdempotent,
  storeIdempotent,
} from '../../../lib/server/idempotency.js';
import { createServerSupabaseClient } from '../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Reports are public, but the reporter's identity is for staff only. An
 * invalid or missing session just means the public view, never an error.
 */
async function resolveStaffToken(request) {
  if (!getBearerToken(request.headers.get('authorization'))) return null;
  try {
    const auth = await requireAuthenticatedRequest(request);
    assertManagedRole(auth);
    return auth.token;
  } catch {
    return null;
  }
}

export const GET = withRouteInstrumentation('reports.GET', async function GET(request) {
  try {
    const params = parseReportListParams(request.nextUrl.searchParams);
    const staff = await resolveStaffToken(request);
    const page = await readReportsPage(params, {
      authToken: staff,
      includePersonal: Boolean(staff),
    });
    return NextResponse.json(page);
  } catch (error) {
    const appError = toAppError(error, 'Failed to read reports');
    if (appError.statusCode >= 500)
      await captureError(error, { route: 'reports.GET' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});

export const POST = withRouteInstrumentation('reports.POST', async function POST(request) {
  let auth;

  try {
    auth = await requireAuthenticatedRequest(request);
    assertReportCreator(auth);
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Authentication required' },
      { status: error.statusCode || 401 },
    );
  }

  const payload = await request.json().catch(() => ({}));
  try {
    validateCreateReportPayload(payload);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 400 });
  }

  const { ai_prediction: aiPrediction, ...reportPayload } = payload || {};

  const idempotencyKey = getIdempotencyKey(request);
  const idempotencyClient = idempotencyKey
    ? createServerSupabaseClient({ authToken: auth.token })
    : null;
  const userId = auth.profile?.id || auth.profile?.user_id || null;

  if (idempotencyKey) {
    const cached = await lookupIdempotent({
      supabase: idempotencyClient,
      key: idempotencyKey,
      route: 'reports.POST',
      userId,
    });
    if (cached) {
      return NextResponse.json(cached.response, {
        status: cached.statusCode,
        headers: { 'x-cityeye-idempotent': 'replay' },
      });
    }
  }

  try {
    const report = await createReport(
      {
        ...reportPayload,
        ...buildReportAuthorFields(auth.profile),
      },
      { authToken: auth.token, aiPrediction: aiPrediction || null, isDemo: auth.demo },
    );

    if (idempotencyKey) {
      void storeIdempotent({
        supabase: idempotencyClient,
        key: idempotencyKey,
        route: 'reports.POST',
        userId,
        statusCode: 201,
        response: report,
      });
    }

    return NextResponse.json(report, { status: 201 });
  } catch (error) {
    const appError = toAppError(error, 'Failed to create report');
    if (appError.statusCode >= 500)
      await captureError(error, { route: 'reports.POST' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
