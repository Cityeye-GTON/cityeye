import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { createTelegramClient } from '../../../../lib/telegram/api.js';
import { handleTelegramUpdate } from '../../../../lib/telegram/bot.js';
import { createTelegramStore } from '../../../../lib/server/telegramStore.js';
import { suggestIntake, transcribeVoice } from '../../../../lib/server/voiceIntake.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isFromTelegram(request, secret) {
  const given = Buffer.from(request.headers.get('x-telegram-bot-api-secret-token') ?? '');
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Telegram calls this with each update. It proves itself with the secret set in setWebhook. */
export async function POST(request) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !secret || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Telegram bot is not configured' }, { status: 503 });
  }
  if (!isFromTelegram(request, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Reading a resident's own words (model, speech to text) runs inside this
  // request, not in after(): on Workers after() rides on waitUntil, which is cut
  // 30 s after the response, and a reading can take up to a minute. The bot says
  // «Читаю ваше сообщение…» first, and a re-sent update is read only once
  // (telegram_claim_freetext).
  const update = await request.json().catch(() => null);
  if (update) {
    await handleTelegramUpdate(update, {
      tg: createTelegramClient(token),
      store: createTelegramStore(),
      voice: true,
      suggestIntake,
      transcribeVoice,
    });
  }

  // Always 200 for a verified call, or Telegram re-sends the update.
  return NextResponse.json({ ok: true });
}
