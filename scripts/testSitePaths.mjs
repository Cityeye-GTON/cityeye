import assert from 'node:assert/strict';
import { pathBelongsToSite } from '../lib/site.js';

const pub = (p) => pathBelongsToSite(p, null, 'public');
for (const p of [
  '/',
  '/about',
  '/about/',
  '/map',
  '/feed',
  '/report',
  '/privacy',
  '/my',
  '/my/',
  '/status/АБ-0001',
  '/status/AB-0001',
])
  assert.equal(pub(p), true, p);
for (const p of ['/d/voice-abai', '/gov', '/auth/sign-in', '/mystuff', '/status', '/aboutx'])
  assert.equal(pub(p), false, p);
assert.equal(pathBelongsToSite('/my', 'voice-abai', 'staff'), false);
assert.equal(pathBelongsToSite('/about', 'voice-abai', 'staff'), false);
assert.equal(pathBelongsToSite('/', 'voice-abai', 'staff'), false);
console.log('site paths ok');
