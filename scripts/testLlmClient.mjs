#!/usr/bin/env node
/**
 * Unit tests for backend/src/llmClient.js — transport with retry +
 * circuit breaker. Stubs global fetch.
 *
 * Run: node scripts/testLlmClient.mjs
 */

import {
  transportFetch,
  transportJson,
  readChatContent,
  breakerSnapshot,
  LLMTransportError,
} from '../backend/src/llmClient.js';

let passed = 0,
  failed = 0;
function assert(cond, label) {
  if (cond) {
    console.log(`  \u2713 ${label}`);
    passed++;
  } else {
    console.error(`  \u2717 ${label}`);
    failed++;
  }
}
function group(name, fn) {
  console.log(`\n${name}`);
  return fn();
}

const realFetch = globalThis.fetch;
function stubFetch(impl) {
  globalThis.fetch = impl;
}
function restoreFetch() {
  globalThis.fetch = realFetch;
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

await group('200 → returns response, no retry', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return jsonResponse(200, { ok: true });
  });
  const data = await transportJson({
    url: 'https://x',
    init: { method: 'POST' },
    breaker: 'test.ok',
    timeoutMs: 1000,
    maxRetries: 2,
  });
  assert(data.ok === true, 'parses JSON');
  assert(calls === 1, `single call (got ${calls})`);
  restoreFetch();
});

await group('500 then 200 → retries once, succeeds', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return calls === 1 ? jsonResponse(500, { err: 'oops' }) : jsonResponse(200, { ok: true });
  });
  const data = await transportJson({
    url: 'https://x',
    init: {},
    breaker: 'test.retry',
    timeoutMs: 1000,
    maxRetries: 2,
  });
  assert(data.ok === true, 'eventual success');
  assert(calls === 2, `2 calls (got ${calls})`);
  restoreFetch();
});

await group('400 → no retry (client error)', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return jsonResponse(400, { err: 'bad' });
  });
  let caught = null;
  try {
    await transportJson({
      url: 'https://x',
      init: {},
      breaker: 'test.client',
      timeoutMs: 1000,
      maxRetries: 3,
    });
  } catch (e) {
    caught = e;
  }
  assert(caught instanceof LLMTransportError, 'throws LLMTransportError');
  assert(caught?.kind === 'client', `kind === client (got ${caught?.kind})`);
  assert(calls === 1, `single call, no retry (got ${calls})`);
  restoreFetch();
});

await group('429 with Retry-After → retries respecting header', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls === 1) {
      return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } });
    }
    return jsonResponse(200, { ok: true });
  });
  const data = await transportJson({
    url: 'https://x',
    init: {},
    breaker: 'test.429',
    timeoutMs: 1000,
    maxRetries: 2,
  });
  assert(data.ok === true, 'eventual success after 429');
  assert(calls === 2, `2 calls (got ${calls})`);
  restoreFetch();
});

await group('breaker opens after 4 transient failures', async () => {
  // fresh breaker name so we don't collide with earlier tests
  stubFetch(async () => jsonResponse(503, { err: 'down' }));
  for (let i = 0; i < 4; i++) {
    try {
      await transportFetch({
        url: 'https://x',
        init: {},
        breaker: 'test.breaker',
        timeoutMs: 1000,
        maxRetries: 0,
      });
    } catch {}
  }
  // Next call should short-circuit with kind=breaker_open WITHOUT calling fetch.
  let fetchCount = 0;
  stubFetch(async () => {
    fetchCount++;
    return jsonResponse(200, {});
  });
  let caught = null;
  try {
    await transportFetch({
      url: 'https://x',
      init: {},
      breaker: 'test.breaker',
      timeoutMs: 1000,
      maxRetries: 0,
    });
  } catch (e) {
    caught = e;
  }
  assert(caught?.kind === 'breaker_open', `kind === breaker_open (got ${caught?.kind})`);
  assert(fetchCount === 0, `breaker prevented fetch (got ${fetchCount})`);
  const snap = breakerSnapshot();
  assert(snap['test.breaker']?.open === true, 'snapshot reports open');
  restoreFetch();
});

await group('network error → kind=network, retried', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 3) throw new TypeError('fetch failed');
    return jsonResponse(200, { ok: true });
  });
  const data = await transportJson({
    url: 'https://x',
    init: {},
    breaker: 'test.network',
    timeoutMs: 1000,
    maxRetries: 3,
  });
  assert(data.ok === true, 'recovers from network errors');
  assert(calls === 3, `3 attempts (got ${calls})`);
  restoreFetch();
});

group('readChatContent', () => {
  const ok = readChatContent({
    choices: [{ finish_reason: 'stop', message: { content: '\n\n{"ok":true}' } }],
  });
  assert(ok.text === '{"ok":true}' && !ok.truncated, 'trims normal content');

  const cut = readChatContent({
    choices: [
      { finish_reason: 'length', message: { content: null, reasoning_content: 'draft thinking' } },
    ],
  });
  assert(cut.text === '', 'content:null never falls back to reasoning_content');
  assert(cut.truncated === true, 'content:null + length is reported as truncated');

  const stop = readChatContent({
    choices: [{ finish_reason: 'stop', message: { content: null } }],
  });
  assert(stop.text === '' && stop.truncated === false, 'content:null + stop is not truncated');

  assert(readChatContent(null).text === '', 'missing body is empty, not a crash');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
