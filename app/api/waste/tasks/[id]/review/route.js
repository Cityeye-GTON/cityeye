import { callWasteRule } from '../../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  return callWasteRule(request, {
    bucket: 'waste-review',
    max: 30,
    fn: 'waste_review_task_as',
    args: {
      p_task_id: id,
      p_approve: body?.approve === true,
      p_note: typeof body?.note === 'string' ? body.note : null,
    },
  });
}
