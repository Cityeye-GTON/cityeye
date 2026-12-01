import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../../lib/server/rateLimit.js';
import { createServiceSupabaseClient } from '../../../../../lib/server/supabaseServer.js';
import { resolveWasteActor, respondToRule } from '../../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF_ROLES = ['inspector', 'akimat'];
const FORBIDDEN = { error: 'Доступно только сотрудникам' };

function isConfigured() {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.TELEGRAM_BOT_USERNAME);
}

/** How many chats are connected. Never returns the chat ids themselves. */
export async function GET(request, { params }) {
  const { slug } = await params;
  const actor = await resolveWasteActor(request, { slug });
  if (!STAFF_ROLES.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });
  if (!isConfigured()) return NextResponse.json({ configured: false });

  const supabase = createServiceSupabaseClient();
  const { data: direction, error } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();
  if (error || !direction) {
    return NextResponse.json({ error: 'Направление не найдено' }, { status: 404 });
  }

  const count = async (table, filter = {}) => {
    const result = await supabase
      .from(table)
      .select('chat_id', { count: 'exact', head: true })
      .eq('direction_id', direction.id)
      .match(filter);
    if (result.error) throw new Error(result.error.message);
    return result.count ?? 0;
  };

  try {
    const [carriers, escalation] = await Promise.all([
      count('telegram_carrier_chats'),
      count('telegram_escalation_chats', { level: 1 }),
    ]);
    return NextResponse.json({ configured: true, carriers, escalation });
  } catch (readError) {
    console.error('[telegram] connection count failed:', readError.message);
    return NextResponse.json({ error: 'Не удалось загрузить' }, { status: 500 });
  }
}

/** Create a one-time invite link. */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'telegram-invite',
    max: 20,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { slug } = await params;
  const actor = await resolveWasteActor(request, { slug });
  if (!STAFF_ROLES.includes(actor.role)) return NextResponse.json(FORBIDDEN, { status: 403 });
  if (!isConfigured()) {
    return NextResponse.json({ error: 'Telegram-бот не подключён' }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  const level = body?.level === undefined ? 1 : body.level;
  if (body?.purpose === 'escalation' && (!Number.isInteger(level) || level < 1 || level > 3)) {
    return NextResponse.json({ error: 'Ступень должна быть от 1 до 3' }, { status: 400 });
  }
  const { data, error } = await createServiceSupabaseClient().rpc('telegram_create_invite', {
    p_direction_slug: slug,
    p_purpose: body?.purpose ?? null,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
    p_level: body?.purpose === 'escalation' ? level : null,
  });
  if (error) return respondToRule('telegram_create_invite', { error });

  return NextResponse.json({
    link: `https://t.me/${process.env.TELEGRAM_BOT_USERNAME}?start=invite_${data}`,
  });
}
