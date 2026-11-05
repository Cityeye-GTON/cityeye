import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import { requireAuthenticatedRequest } from '../../../../lib/server/requestAuth.js';
import { createServiceSupabaseClient } from '../../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function signedInProfile(request) {
  const { profile, demo } = await requireAuthenticatedRequest(request);
  return demo ? null : profile;
}

function authFailure(error) {
  if (error.statusCode === 401 || error.statusCode === 403) {
    return NextResponse.json({ error: 'Нужно войти в аккаунт' }, { status: error.statusCode });
  }
  console.error('[me telegram] failed:', error.message);
  return NextResponse.json({ error: 'Не удалось выполнить' }, { status: 500 });
}

/** Whether this account's Telegram is connected. Never returns the chat id. */
export async function GET(request) {
  try {
    const profile = await signedInProfile(request);
    if (!profile) return NextResponse.json({ error: 'Нужно войти в аккаунт' }, { status: 401 });

    const { data, error } = await createServiceSupabaseClient()
      .from('telegram_user_chats')
      .select('user_id')
      .eq('user_id', profile.id)
      .maybeSingle();
    if (error) throw new Error(error.message);

    return NextResponse.json({
      configured: Boolean(process.env.TELEGRAM_BOT_USERNAME),
      linked: Boolean(data),
    });
  } catch (error) {
    return authFailure(error);
  }
}

/** A one-time link that connects the chat that opens it to this account. */
export async function POST(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'telegram-link',
    max: 10,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  try {
    const profile = await signedInProfile(request);
    if (!profile) return NextResponse.json({ error: 'Нужно войти в аккаунт' }, { status: 401 });
    if (!process.env.TELEGRAM_BOT_USERNAME) {
      return NextResponse.json({ error: 'Telegram-бот не подключён' }, { status: 503 });
    }

    const { data, error } = await createServiceSupabaseClient().rpc(
      'telegram_create_account_link',
      {
        p_user_id: profile.id,
      },
    );
    if (error) throw new Error(error.message);

    return NextResponse.json({
      link: `https://t.me/${process.env.TELEGRAM_BOT_USERNAME}?start=link_${data}`,
    });
  } catch (error) {
    return authFailure(error);
  }
}
