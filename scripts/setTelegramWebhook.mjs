#!/usr/bin/env node
/**
 * Point the Telegram bot at a deployment. Reads TELEGRAM_BOT_TOKEN and
 * TELEGRAM_WEBHOOK_SECRET from the environment.
 *
 * Run: node --env-file=.env.local scripts/setTelegramWebhook.mjs https://your-domain
 */
const origin = process.argv[2];
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!origin?.startsWith('https://') || !token || !secret) {
  console.error(
    'Usage: set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET, pass an https:// origin',
  );
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    url: `${origin.replace(/\/$/, '')}/api/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ['message', 'callback_query'],
  }),
});

const data = await res.json();
console.log(data.ok ? 'Webhook is set.' : `Failed: ${data.description}`);
process.exit(data.ok ? 0 : 1);
