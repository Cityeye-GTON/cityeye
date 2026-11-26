#!/usr/bin/env node
/** Tests for this browser's «Поддержать» memory. Run: node scripts/testSupporter.mjs */
import {
  isSupported,
  rememberSupport,
  supportedSet,
  supporterId,
  SUPPORTED_CAP,
} from '../lib/client/supporter.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

const throwing = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

console.log('supporterId');
{
  const storage = memoryStorage();
  const first = supporterId(storage);
  assert(UUID.test(first), 'a v4 uuid');
  assert(storage.data.cityeye_supporter === first, 'kept in cityeye_supporter');
  assert(supporterId(storage) === first, 'the same id next time');
  const other = memoryStorage({ cityeye_supporter: 'not-a-uuid' });
  const fixed = supporterId(other);
  assert(UUID.test(fixed) && fixed !== 'not-a-uuid', 'a broken stored value is replaced');
  const kept = memoryStorage({ cityeye_supporter: first.toUpperCase() });
  assert(supporterId(kept) === first.toUpperCase(), 'a stored uuid is used as is');
}

console.log('storage blocked');
{
  const a = supporterId(throwing);
  const b = supporterId(throwing);
  assert(UUID.test(a), 'still a uuid');
  assert(a === b, 'the same id for the page');
  assert(UUID.test(supporterId(null)), 'no storage: a uuid');
  assert(supportedSet(throwing).size === 0, 'supportedSet: empty');
  let threw = false;
  try {
    rememberSupport('p1', true, throwing);
  } catch {
    threw = true;
  }
  assert(!threw, 'rememberSupport does not throw');
  assert(isSupported('p1', throwing) === false, 'isSupported: false');
}

console.log('rememberSupport');
{
  const storage = memoryStorage();
  rememberSupport('p1', true, storage);
  rememberSupport('p2', true, storage);
  assert(supportedSet(storage).has('p1') && supportedSet(storage).has('p2'), 'adds');
  assert(isSupported('p1', storage), 'isSupported');
  rememberSupport('p1', true, storage);
  assert(supportedSet(storage).size === 2, 'no duplicates');
  rememberSupport('p1', false, storage);
  assert(!supportedSet(storage).has('p1') && supportedSet(storage).has('p2'), 'removes');
  assert(JSON.parse(storage.data.cityeye_supported).includes('p2'), 'kept in cityeye_supported');
  const broken = memoryStorage({ cityeye_supported: '{oops' });
  assert(supportedSet(broken).size === 0, 'broken json reads as empty');
  rememberSupport('p9', true, broken);
  assert(supportedSet(broken).has('p9'), 'broken json is replaced');
}

console.log('cap');
{
  const storage = memoryStorage();
  for (let i = 0; i < SUPPORTED_CAP + 5; i += 1) rememberSupport(`p${i}`, true, storage);
  const set = supportedSet(storage);
  assert(set.size === SUPPORTED_CAP, `at most ${SUPPORTED_CAP}`);
  assert(!set.has('p0') && set.has(`p${SUPPORTED_CAP + 4}`), 'the oldest dropped first');
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll passed');
