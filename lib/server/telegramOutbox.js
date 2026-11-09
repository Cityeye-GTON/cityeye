import { createTelegramClient } from '../telegram/api.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

const BATCH_SIZE = 25;
const MAX_ATTEMPTS = 5;

/** Send queued Telegram messages. Called by the notifications cron. */
export async function deliverTelegramOutbox() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { processed: 0, sent: 0, failed: 0, reason: 'not configured' };
  }

  const supabase = createServiceSupabaseClient();
  const tg = createTelegramClient(token);

  const { data: messages, error } = await supabase
    .from('telegram_outbox')
    .select('id,chat_id,body,photo_url,reply_markup,attempts')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(BATCH_SIZE);
  if (error) throw new Error(`telegram outbox: ${error.message}`);

  let sent = 0;
  let failed = 0;

  for (const message of messages ?? []) {
    try {
      if (message.photo_url) {
        await tg.sendPhoto(
          message.chat_id,
          message.photo_url,
          message.body,
          message.reply_markup ? { reply_markup: message.reply_markup } : {},
        );
      } else {
        await tg.sendMessage(
          message.chat_id,
          message.body,
          message.reply_markup ? { reply_markup: message.reply_markup } : {},
        );
      }
      await supabase
        .from('telegram_outbox')
        .update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
        .eq('id', message.id);
      sent += 1;
    } catch (sendError) {
      const attempts = message.attempts + 1;
      await supabase
        .from('telegram_outbox')
        .update({
          attempts,
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          last_error: sendError.message.slice(0, 300),
        })
        .eq('id', message.id);
      failed += 1;
    }
  }

  return { processed: messages?.length ?? 0, sent, failed };
}
