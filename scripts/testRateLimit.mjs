#!/usr/bin/env node
/** A made-up token must not reset a limit. Run: node scripts/testRateLimit.mjs */
import { registerHooks } from 'node:module';

// Plain Node needs the file name to load next/server.
registerHooks({
  resolve: (name, context, next) => next(name === 'next/server' ? 'next/server.js' : name, context),
});
process.env.NODE_ENV = 'production';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.ENABLE_RATE_LIMIT;
// Nothing listens here: the shared check fails at once and nothing leaves the machine.
process.env.SUPABASE_URL = 'http://127.0.0.1:9';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
console.warn = () => {};

const { enforceRateLimit, enforceSharedRateLimit } = await import('../lib/server/rateLimit.js');

let failed = 0;
function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` (${detail})`}`);
  if (!ok) failed += 1;
}
const request = (ip, headers = {}) => ({
  headers: new Headers({ 'cf-connecting-ip': ip, ...headers }),
});
async function countAllowed(bucket, makeRequest) {
  let allowed = 0;
  for (let i = 0; i < 30; i += 1) {
    const result = await enforceRateLimit(makeRequest(i), { bucket, max: 5, windowSec: 60 });
    if (result.allowed) allowed += 1;
  }
  return allowed;
}

const plain = await countAllowed('plain', () => request('203.0.113.7'));
check(plain === 5, '30 requests from one address: 5 pass', plain);
const tokens = await countAllowed('tokens', (i) =>
  request('203.0.113.7', { authorization: `Bearer made-up-${String(i).padStart(24, '0')}` }),
);
check(tokens === 5, 'a new made-up token each time: still 5', tokens);
const people = await countAllowed('people', (i) => request(`203.0.113.${i}`));
check(people === 30, 'different addresses have their own limits', people);

const options = { bucket: 'shared', max: 5, windowSec: 60 };
const open = await enforceSharedRateLimit(request('203.0.113.7'), options);
check(open.allowed, 'the shared check is down: ordinary actions pass');
const closed = await enforceSharedRateLimit(request('203.0.113.7'), {
  ...options,
  failClosed: true,
});
check(!closed.allowed, 'the shared check is down: uploads and paid calls are refused');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
