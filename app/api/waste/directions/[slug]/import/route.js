import { callWasteRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  const { slug } = await params;
  const body = await request.json().catch(() => ({}));

  return callWasteRule(request, {
    bucket: 'waste-import',
    max: 10,
    fn: 'waste_import_sites_as',
    args: { p_direction_slug: slug, p_rows: body?.sites ?? [] },
  });
}
