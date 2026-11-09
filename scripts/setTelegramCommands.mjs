#!/usr/bin/env node
/**
 * Fill Telegram's own "Menu" button with the bot's commands, in Russian and
 * Kazakh. Reads TELEGRAM_BOT_TOKEN from the environment.
 *
 * Run: node --env-file=.env.local scripts/setTelegramCommands.mjs
 */
import { createTelegramClient } from '../lib/telegram/api.js';
import { BOT_COMMANDS } from '../lib/telegram/menu.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Set TELEGRAM_BOT_TOKEN');
  process.exit(1);
}

const tg = createTelegramClient(token);
await tg.setMyCommands(BOT_COMMANDS.ru);
await tg.setMyCommands(BOT_COMMANDS.ru, 'ru');
await tg.setMyCommands(BOT_COMMANDS.kk, 'kk');
console.log('Commands are set.');
