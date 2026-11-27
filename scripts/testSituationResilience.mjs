#!/usr/bin/env node
/**
 * The wall screen survives hiccups: a failed lookup is not "no access", and
 * one 401/403 does not lock the screen.
 * Run: node scripts/testSituationResilience.mjs
 */
import { resolveDirectionActor } from '../lib/server/directionActor.js';
import { INITIAL_ACCESS, nextAccessState } from '../lib/directions/situationView.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const withToken = new Request('https://example.test/api', {
  headers: { authorization: 'Bearer test-token' },
});
const httpError = (message, statusCode, extra = {}) =>
  Object.assign(new Error(message), { statusCode, ...extra });
const profile = { id: 'user-1', status: 'active' };
const authenticate = async () => ({ profile });

// A client whose every call throws, as when the database is unreachable.
const throwingClient = {
  from() {
    throw new Error('fetch failed');
  },
};
// A client that answers with an error, as PostgREST does on a stall.
const erroringClient = {
  from() {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: { message: 'timeout' } }),
    };
    return query;
  },
};
const roleClient = (role) => ({
  from() {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: role ? { role } : null, error: null }),
    };
    return query;
  },
});

const quiet = console.warn;
console.warn = () => {};
try {
  console.log('Actor lookup');
  let actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    { authenticate, client: throwingClient },
  );
  assert(actor.lookupFailed === true, 'a client that throws → lookupFailed');
  assert(actor.userId === null && actor.role === 'resident', 'and still no user, no role');

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    { authenticate, client: erroringClient },
  );
  assert(actor.lookupFailed === true, 'a query error → lookupFailed');

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    {
      authenticate: async () => {
        throw new Error('network down');
      },
    },
  );
  assert(actor.lookupFailed === true, 'auth that throws without a status → lookupFailed');

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    {
      authenticate: async () => {
        throw httpError('fetch failed', 401, { retryable: true });
      },
    },
  );
  assert(actor.lookupFailed === true, 'auth service unreachable (retryable) → lookupFailed');

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    {
      authenticate: async () => {
        throw httpError('Profile load failed', 500);
      },
    },
  );
  assert(actor.lookupFailed === true, 'profile read 500 → lookupFailed');

  // 400: Supabase answers an ended session (session_not_found) with 400.
  for (const status of [400, 401, 403, 404]) {
    actor = await resolveDirectionActor(
      withToken,
      { slug: 'abai' },
      {
        authenticate: async () => {
          throw httpError('no', status);
        },
      },
    );
    assert(
      actor.lookupFailed === undefined && actor.userId === null,
      `a real ${status} is not a failure`,
    );
  }

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    { authenticate, client: roleClient('leader') },
  );
  assert(
    actor.role === 'leader' && actor.userId === 'user-1' && actor.lookupFailed === undefined,
    'a member gets the role, no failure flag',
  );

  actor = await resolveDirectionActor(
    withToken,
    { slug: 'abai' },
    { authenticate, client: roleClient(null) },
  );
  assert(
    actor.role === 'resident' && actor.userId === 'user-1' && actor.lookupFailed === undefined,
    'no membership → resident, no failure flag',
  );

  actor = await resolveDirectionActor(new Request('https://example.test/api'), { slug: 'abai' });
  assert(actor.userId === null && actor.lookupFailed === undefined, 'no token → no failure flag');
} finally {
  console.warn = quiet;
}

console.log('Access lock');
let access = INITIAL_ACCESS;
assert(access.denied === false, 'starts open');
access = nextAccessState(access, 403);
assert(access.denied === false, 'one 403 does not lock');
access = nextAccessState(access, 200);
assert(access.denied === false && access.denials === 0, 'an answer resets the count');
access = nextAccessState(nextAccessState(access, 401), 503);
assert(access.denied === false && access.denials === 1, 'a network error neither locks nor resets');
access = nextAccessState(access, 403);
assert(access.denied === true, 'two denials in a row lock');
assert(nextAccessState(access, 200).denied === true, 'once locked it stays locked');
assert(
  nextAccessState(nextAccessState(INITIAL_ACCESS, 401), 401).denied === true,
  'two 401 in a row lock',
);

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll situation resilience checks passed');
