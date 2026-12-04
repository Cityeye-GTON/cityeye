import { callWasteRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  return callWasteRule(request, {
    bucket: 'waste-status',
    max: 20,
    fn: 'waste_submit_status_as',
    args: { p_site_id: id, p_status: body?.status ?? null, p_photo_url: body?.photo_url ?? null },
  });
}
