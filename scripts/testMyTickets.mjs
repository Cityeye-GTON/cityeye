#!/usr/bin/env node
/** Tests for the local ticket store and the Telegram ticket link. Run: node scripts/testMyTickets.mjs */
import {
  rememberTicket,
  readTickets,
  ticketsLink,
  importTicketsFromHash,
} from '../lib/client/myTickets.js';
import { ticketDeepLink } from '../lib/telegram/deepLink.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}
const uuid = (n) => `1a2b3c4d-0000-4000-8000-${String(n).padStart(12, '0')}`;
const code = (n) => `АБ-${String(n).padStart(4, '0')}`;

{
  const s = memoryStorage();
  for (let i = 1; i <= 25; i += 1) rememberTicket({ code: code(i), secret: uuid(i) }, s);
  const list = readTickets(s);
  assert(list.length === 20, '25 remembered keep 20');
  assert(list[0].code === code(6) && list[19].code === code(25), 'newest last, oldest dropped');
}
{
  const s = memoryStorage();
  rememberTicket({ code: code(1), secret: uuid(1) }, s);
  rememberTicket({ code: code(2), secret: uuid(2) }, s);
  rememberTicket({ code: code(1), secret: uuid(1) }, s);
  assert(readTickets(s).length === 2, 'same code is not duplicated');
}
{
  const s = memoryStorage();
  rememberTicket({ code: 'bad', secret: uuid(1) }, s);
  rememberTicket({ code: code(1), secret: 'nope' }, s);
  rememberTicket(null, s);
  assert(readTickets(s).length === 0, 'malformed tickets are ignored');
  s.setItem('cityeye_tickets', '{not json');
  assert(readTickets(s).length === 0, 'broken storage reads as empty');
}
{
  const s = memoryStorage();
  rememberTicket({ code: code(1), secret: uuid(1) }, s);
  rememberTicket({ code: 'КН-0002', secret: uuid(2) }, s);
  const link = ticketsLink('https://cityeye.kz', s);
  assert(link.startsWith('https://cityeye.kz/my#t='), 'link points to /my#t=');
  const hash = link.slice(link.indexOf('#'));
  const t = memoryStorage();
  const n = importTicketsFromHash(hash, t);
  const got = readTickets(t);
  assert(n === 2 && got.length === 2, 'link imports both tickets');
  assert(got[1].code === 'КН-0002' && got[1].secret === uuid(2), 'code and secret round-trip');
}
{
  const t = memoryStorage();
  const raw = `#t=${code(1)}.${uuid(1)},garbage,АБ-0002.not-a-uuid,КН-0003.${uuid(3)}`;
  const n = importTicketsFromHash(raw, t);
  assert(
    n === 2 &&
      readTickets(t)
        .map((x) => x.code)
        .join() === 'АБ-0001,КН-0003',
    'raw hash parsed, junk ignored',
  );
  assert(importTicketsFromHash('', t) === 0, 'empty hash imports nothing');
  assert(importTicketsFromHash('#x=1', t) === 0, 'foreign hash imports nothing');
}
{
  const ok = memoryStorage();
  assert(rememberTicket({ code: code(1), secret: uuid(1) }, ok) === true, 'remember: true when written');
  assert(rememberTicket({ code: code(1), secret: uuid(1) }, ok) === true, 'remember: true when already stored');
  const full = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert(rememberTicket({ code: code(2), secret: uuid(2) }, full) === false, 'remember: false when the write fails');
  assert(rememberTicket({ code: code(2), secret: uuid(2) }, null) === false, 'remember: false without storage');
}
{
  const s = '1a2b3c4d-5e6f-4000-8000-000000000000';
  assert(
    ticketDeepLink({ code: 'АБ-0001', secret: s }, 'cityeye_bot') ===
      'https://t.me/cityeye_bot?start=t_AB0001_1a2b3c4d',
    'ticketDeepLink АБ',
  );
  assert(
    ticketDeepLink({ code: 'КН-0012', secret: s }, 'cityeye_bot') ===
      'https://t.me/cityeye_bot?start=t_KN0012_1a2b3c4d',
    'ticketDeepLink КН',
  );
  assert(ticketDeepLink({ code: 'АБ-0001', secret: s }, '') === null, 'no bot -> null');
  assert(
    ticketDeepLink({ code: 'АБ-0001', secret: s }, undefined) === null,
    'undefined bot -> null',
  );
}

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
