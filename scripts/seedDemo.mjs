#!/usr/bin/env node
/**
 * Fill both directions with demo data.
 * `npm run seed:demo` = `npm run demo:refresh` (scripts/demo/refresh.mjs), kept
 * under its old name. Since P11 it also checks the situation centers, the live
 * residents' site (/api/public/stats) and that nothing was queued for Telegram,
 * and exits 1 if any check fails. The story itself is lib/demo/timeline.js;
 * writing it is scripts/demo/data.mjs.
 *
 * Run: node --env-file=.env.local scripts/seedDemo.mjs
 */
await import('./demo/refresh.mjs');
