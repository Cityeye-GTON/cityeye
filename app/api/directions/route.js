import { NextResponse } from 'next/server';
import { readActiveDirections } from '../../../lib/server/directionRepository.js';
import { toAppError } from '../../../lib/server/errors.js';
import { captureError, withRouteInstrumentation } from '../../../lib/server/observability.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withRouteInstrumentation('directions.GET', async function GET() {
  try {
    return NextResponse.json({ items: await readActiveDirections() });
  } catch (error) {
    const appError = toAppError(error, 'Failed to read directions');
    await captureError(error, { route: 'directions.GET' }).catch(() => {});
    return NextResponse.json(appError.toJSON(), { status: appError.statusCode });
  }
});
