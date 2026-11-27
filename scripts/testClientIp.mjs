#!/usr/bin/env node
/** Tests for the one way the caller's address is read. Run: node scripts/testClientIp.mjs */
import { addressKey, pickClientIp } from '../lib/server/clientAddress.js';
import { readFileSync } from 'node:fs';
import { pickClientIp as fromSupport } from '../lib/server/support.js';

let failed = 0;
function check(cond, label, detail = '') {
  console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` (${detail})` : ''}`);
  if (!cond) failed += 1;
}

const request = (headers) => ({ headers: new Headers(headers) });

function withEnv(env, fn) {
  const saved = { NODE_ENV: process.env.NODE_ENV, VERCEL: process.env.VERCEL };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const prod = { NODE_ENV: 'production', VERCEL: undefined };
const dev = { NODE_ENV: 'development', VERCEL: undefined };

// rateLimit.js imports next/server, which plain Node cannot load: read its source.
const rateLimitSource = readFileSync(
  new URL('../lib/server/rateLimit.js', import.meta.url),
  'utf8',
);
check(
  fromSupport === pickClientIp &&
    rateLimitSource.includes("from './clientAddress.js'") &&
    !/x-forwarded-for|x-real-ip|cf-connecting-ip/i.test(rateLimitSource),
  'rate limits and supports read the address the same way',
);

withEnv(prod, () => {
  const spoofed = pickClientIp(request({ 'x-forwarded-for': '198.51.100.9, 10.0.0.1' }));
  check(spoofed === 'anon', 'production, only a made-up X-Forwarded-For → anon', spoofed);

  const both = pickClientIp(
    request({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.9' }),
  );
  check(both === '203.0.113.7', 'both headers → the Cloudflare address', both);

  const realIp = pickClientIp(request({ 'x-real-ip': '198.51.100.20' }));
  check(realIp === 'anon', 'production off Vercel: x-real-ip is not trusted', realIp);

  const v6 = pickClientIp(request({ 'cf-connecting-ip': '2001:db8:abcd:12:1:2:3:4' }));
  check(
    addressKey(v6) === '2001:0db8:abcd:0012::/64',
    'IPv6 Cloudflare address → its /64',
    addressKey(v6),
  );
  check(
    addressKey(pickClientIp(request({ 'cf-connecting-ip': '2001:db8:abcd:12:ffff::9' }))) ===
      addressKey(v6),
    'another address in the same /64 → the same key',
  );
});

withEnv({ NODE_ENV: 'production', VERCEL: '1' }, () => {
  const realIp = pickClientIp(
    request({ 'x-real-ip': '198.51.100.20', 'x-forwarded-for': '1.1.1.1' }),
  );
  check(realIp === '198.51.100.20', 'on Vercel: x-real-ip', realIp);
});

withEnv(dev, () => {
  const local = pickClientIp(request({ 'x-forwarded-for': ' 192.0.2.5 , 10.0.0.1' }));
  check(local === '192.0.2.5', 'local run: first X-Forwarded-For entry', local);
  const none = pickClientIp(request({}));
  check(none === 'anon', 'no headers → anon', none);
});

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
