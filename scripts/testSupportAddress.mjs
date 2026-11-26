#!/usr/bin/env node
/** Tests for the address a support is limited by. Run: node scripts/testSupportAddress.mjs */
import { addressKey } from '../lib/server/support.js';

let failed = 0;
const eq = (input, want) => {
  const got = addressKey(input);
  const ok = got === want;
  console.log(`  ${ok ? '✓' : '✗'} ${input} -> ${got}${ok ? '' : ` (wanted ${want})`}`);
  if (!ok) failed += 1;
};
const same = (a, b) => eq(a, addressKey(b));
const differ = (a, b) => {
  const ok = addressKey(a) !== addressKey(b);
  console.log(`  ${ok ? '✓' : '✗'} ${a} differs from ${b}`);
  if (!ok) failed += 1;
};

eq('203.0.113.7', '203.0.113.7');
eq('anon', 'anon');
eq('', '');
eq('::ffff:1.2.3.4', '1.2.3.4');
eq('::FFFF:102:304', '1.2.3.4');
eq('0:0:0:0:0:ffff:1.2.3.4', '1.2.3.4');
eq('2001:db8:1:2:3:4:5:6', '2001:0db8:0001:0002::/64');
eq('2001:DB8:1:2::9', '2001:0db8:0001:0002::/64');
eq('2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0db8:0001:0002::/64');
eq('2001:db8::1', '2001:0db8:0000:0000::/64');
eq('::1', '0000:0000:0000:0000::/64');
eq('fe80::1%en0', 'fe80:0000:0000:0000::/64');
same('2001:db8:1:2::1', '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd');
same('2001:db8:1:2::1', '2001:db8:1:2:0:0:0:1');
differ('2001:db8:1:2::1', '2001:db8:1:3::1');
differ('2001:db8:1:2::1', '2001:db9:1:2::1');
eq('1:2:3::4::5', '1:2:3::4::5');
eq('gggg::1', 'gggg::1');
eq('1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8:9');
console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
