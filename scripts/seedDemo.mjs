#!/usr/bin/env node
/**
 * Fill both directions with demo data: the same as `npm run demo:refresh`
 * (scripts/demo/refresh.mjs), kept under its old name. The story itself is
 * lib/demo/timeline.js; writing it is scripts/demo/data.mjs.
 *
 * Run: node --env-file=.env.local scripts/seedDemo.mjs
 */
await import('./demo/refresh.mjs');
