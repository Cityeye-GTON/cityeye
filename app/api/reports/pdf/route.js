import { NextResponse } from 'next/server';
import { AI_PIPELINE_ENABLED } from '../../../../lib/server/featureFlags.js';
import { buildAnalyticsOverview } from '../../../../backend/src/analytics.js';
import { readAnalyticsSource } from '../../../../lib/server/reportRepository.js';
import {
  buildStatisticalPredictions,
  generateAiForecast,
} from '../../../../backend/src/predictions.js';
import { generatePdfReport } from '../../../../backend/src/pdfReport.js';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { captureError, withRouteInstrumentation } from '../../../../lib/server/observability.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withRouteInstrumentation('reports.pdf.GET', async function GET(request) {
  const rl = await enforceRateLimit(request, { bucket: 'pdf', max: 5, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  try {
    const url = new URL(request.url);
    const withAi = AI_PIPELINE_ENABLED && url.searchParams.get('ai') !== 'false';

    // Gather all data in parallel
    const { reports, summary } = await readAnalyticsSource();
    const analytics = { ...buildAnalyticsOverview(reports), ...summary };
    const predictions = buildStatisticalPredictions(reports);

    let aiForecast = null;
    if (withAi) {
      try {
        aiForecast = await generateAiForecast(predictions);
      } catch {
        // AI forecast is optional — PDF still generates without it
      }
    }

    let pdfBuffer;
    try {
      pdfBuffer = await generatePdfReport({ analytics, predictions, aiForecast });
    } catch (pdfError) {
      // pdfmake/pdfkit relies on Node streams that are not fully supported
      // under the Cloudflare Workers (vinext/workerd) runtime — fail clearly
      // instead of surfacing an opaque engine error.
      await captureError(pdfError, { route: 'reports.pdf.GET', stage: 'generate' }).catch(() => {});
      return NextResponse.json(
        { error: 'PDF generation is unavailable in this runtime', detail: pdfError.message },
        { status: 503 },
      );
    }

    const filename = `cityeye-report-${new Date().toISOString().slice(0, 10)}.pdf`;

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pdfBuffer.length),
      },
    });
  } catch (error) {
    await captureError(error, { route: 'reports.pdf.GET' }).catch(() => {});
    return NextResponse.json(
      { error: 'Failed to generate PDF report', detail: error.message },
      { status: 500 },
    );
  }
});
