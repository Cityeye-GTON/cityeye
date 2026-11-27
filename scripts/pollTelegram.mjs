#!/usr/bin/env node
/**
 * Run the bot from a laptop, without a deployment or webhook: polls Telegram,
 * handles updates and sends queued messages. For testing only. Telegram allows
 * either polling or a webhook, so this refuses to run if a webhook is set.
 *
 * Run: node --env-file=.env.local scripts/pollTelegram.mjs [seconds]
 */
import { createTelegramClient } from '../lib/telegram/api.js';
import { handleTelegramUpdate } from '../lib/telegram/bot.js';
import { parseSitePayload } from '../lib/telegram/deepLink.js';
import { createTelegramStore } from '../lib/server/telegramStore.js';
import { deliverTelegramOutbox } from '../lib/server/telegramOutbox.js';

const DEFAULT_RUN_SECONDS = 1800;
const ERROR_PAUSE_MS = 3000;

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set');
  process.exit(1);
}

const stopAt = Date.now() + (Number(process.argv[2]) || DEFAULT_RUN_SECONDS) * 1000;
const tg = createTelegramClient(token);
const store = createTelegramStore();
let offset;

/** What arrived, without any personal data. */
function describeUpdate(update) {
  if (update.callback_query) return 'button';
  if (update.message?.photo) return 'photo';
  const text = update.message?.text ?? '';
  if (!text.startsWith('/start')) return 'other message';
  return parseSitePayload(text.split(/\s+/)[1]) ? '/start with a site' : '/start without a site';
}

console.log('Polling Telegram...');
while (Date.now() < stopAt) {
  try {
    const updates = await tg.getUpdates(offset);
    for (const update of updates) {
      offset = update.update_id + 1;
      console.log(`update: ${describeUpdate(update)}`);
      await handleTelegramUpdate(update, { tg, store, voice: true });
    }
    const delivery = await deliverTelegramOutbox();
    if (delivery.processed > 0)
      console.log(`outbox: sent ${delivery.sent}, failed ${delivery.failed}`);
  } catch (error) {
    console.error('poll failed:', error.message);
    await new Promise((resolve) => setTimeout(resolve, ERROR_PAUSE_MS));
  }
}
console.log('Stopped.');
