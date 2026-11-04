#!/usr/bin/env node
/** Unit tests for lib/client/photoKey.js. Run: node scripts/testPhotoKey.mjs */
import { buildPhotoKey } from '../lib/client/photoKey.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}
const SAFE_KEY = /^[a-z0-9.-]+$/i;

const cyrillic = buildPhotoKey({ fileName: 'Снимок экрана (1).PNG', mimeType: '', id: 'abc' });
assert(SAFE_KEY.test(cyrillic), `cyrillic name gives a safe key (${cyrillic})`);
assert(cyrillic.endsWith('.png'), 'extension comes from the name when mime is empty');

assert(
  buildPhotoKey({ fileName: 'a.png', mimeType: 'image/jpeg', id: 'x' }).endsWith('.jpg'),
  'compressed blob: mime wins over the original extension',
);
assert(
  buildPhotoKey({ fileName: 'noext', mimeType: '', id: 'x' }).endsWith('.jpg'),
  'unknown type falls back to jpg',
);
assert(
  buildPhotoKey({ prefix: 'completion 1/2', mimeType: 'image/webp', id: 'x' }) ===
    'completion-1-2-x.webp',
  'prefix is sanitized',
);

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
