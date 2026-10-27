#!/usr/bin/env node
/**
 * Валидация Almaty Knowledge Base.
 * Прогоняет набор реальных адресов/типов и проверяет, что детектор
 * района, категория улицы, SLA-матрица и маршрутизация работают.
 *
 * Запуск:   node scripts/testAlmatyKnowledge.mjs
 */

import {
  detectDistrict,
  detectDistrictByCoords,
  detectStreetCategory,
  getSLA,
  getPrimaryDepartment,
  buildRoutingContext,
  DISTRICTS,
  DEPARTMENTS,
} from '../backend/src/almatyKnowledge.js';

let passed = 0;
let failed = 0;
const failures = [];

function assert(name, cond, details) {
  if (cond) {
    passed++;
    process.stdout.write('.');
  } else {
    failed++;
    failures.push({ name, details });
    process.stdout.write('F');
  }
}

/* ---------- detectDistrict ---------- */
const districtCases = [
  { address: 'пр. Аль-Фараби 77', expect: 'bostandyk' },
  { address: 'ул. Абая 150', expect: 'almaly' },
  { address: 'мкр. Орбита-2 д.5', expect: 'bostandyk' },
  { address: 'мкр. Самал-2', expect: 'medeu' },
  { address: 'мкр. Аксай-4', expect: 'auezov' },
  { address: 'мкр. Калкаман', expect: 'nauryzbay' },
  { address: 'ул. Суюнбая 150', expect: 'turksib' },
  { address: 'мкр. Шанырак', expect: 'alatau' },
  { address: 'мкр. Жетысу-1', expect: 'zhetysu' },
  { address: 'г. Алматы, неизвестная улица', expect: null },
];

for (const { address, expect } of districtCases) {
  const r = detectDistrict(address);
  const actual = r?.districtKey || null;
  assert(`detectDistrict("${address}")`, actual === expect, { expect, actual });
}

/* ---------- detectStreetCategory ---------- */
const streetCases = [
  { address: 'пр. Аль-Фараби 77', expect: 'A' },
  { address: 'пр. Достык 200', expect: 'A' },
  { address: 'ул. Рыскулова 50', expect: 'A' },
  { address: 'ул. Панфилова 10', expect: 'B' },
  { address: 'мкр. Орбита-2 д.5', expect: 'local' },
  { address: '', expect: 'local' },
];

for (const { address, expect } of streetCases) {
  const actual = detectStreetCategory(address);
  assert(`detectStreetCategory("${address}")`, actual === expect, { expect, actual });
}

/* ---------- getSLA ---------- */
const slaCases = [
  { type: 'road', cat: 'A', sev: 'critical', expectHours: 2 },
  { type: 'road', cat: 'B', sev: 'high', expectHours: 48 },
  { type: 'utilities', cat: 'any', sev: 'critical', expectHours: 1 },
  { type: 'lighting', cat: 'A', sev: 'medium', expectHours: 120 },
  { type: 'waste', cat: 'local', sev: 'high', expectHours: 24 },
];

for (const { type, cat, sev, expectHours } of slaCases) {
  const sla = getSLA(type, cat, sev);
  assert(`getSLA(${type}/${cat}/${sev}) = ${expectHours}h`, sla.hours === expectHours, {
    expect: expectHours,
    actual: sla.hours,
  });
}

/* ---------- getPrimaryDepartment ---------- */
const deptCases = [
  { type: 'road', sev: 'high', expect: 'УГМ' },
  { type: 'lighting', sev: 'medium', expect: 'Горсвет' },
  { type: 'utilities', sev: 'critical', expect: 'Алматы Су' },
  { type: 'waste', sev: 'medium', expect: 'Тазалык' },
  { type: 'greenery', sev: 'low', expect: 'Жасыл Алматы' },
];

for (const { type, sev, expect } of deptCases) {
  const d = getPrimaryDepartment(type, sev);
  assert(`getPrimaryDepartment(${type}/${sev}) = ${expect}`, d.shortName === expect, {
    expect,
    actual: d.shortName,
  });
}

/* ---------- detectDistrictByCoords ---------- */
const coordCases = [
  { lat: 43.22, lng: 76.906, expect: 'bostandyk' }, // центр бостандыка
  { lat: 43.245, lng: 76.975, expect: 'medeu' },
  { lat: 43.345, lng: 76.835, expect: 'alatau' },
  { lat: 43.205, lng: 76.77, expect: 'nauryzbay' },
  { lat: 50.0, lng: 50.0, expect: null }, // вне Алматы
];
for (const { lat, lng, expect } of coordCases) {
  const r = detectDistrictByCoords(lat, lng);
  const actual = r?.districtKey || null;
  assert(`detectDistrictByCoords(${lat},${lng})`, actual === expect, { expect, actual });
}

/* ---------- buildRoutingContext e2e ---------- */
const e2e = buildRoutingContext({
  type: 'road',
  severity: 'high',
  address: 'пр. Аль-Фараби 77',
  reporterRole: 'citizen',
});
assert('e2e: district = Бостандыкский', /Бостандык/.test(e2e.district), e2e);
assert('e2e: streetCategory = A', e2e.streetCategory === 'A', e2e);
assert('e2e: slaHours = 24 (A/high)', e2e.slaHours === 24, e2e);
assert('e2e: primaryDept УГМ', /УГМ|мобильн/i.test(e2e.primaryDepartment), e2e);
assert('e2e: route=government', e2e.route === 'government', e2e);

const e2eBiz = buildRoutingContext({
  type: 'road',
  severity: 'medium',
  address: 'ул. Абая 10',
  reporterRole: 'business',
});
assert('e2e business → shared', e2eBiz.route === 'shared', e2eBiz);

/* ---------- sanity: все районы имеют keywords ---------- */
for (const [key, d] of Object.entries(DISTRICTS)) {
  assert(`district ${key} has keywords`, Array.isArray(d.keywords) && d.keywords.length > 0, {
    key,
  });
  assert(`district ${key} has phone`, /\+7/.test(d.phone || ''), { key });
}

/* ---------- sanity: отделы не пустые ---------- */
for (const [key, dp] of Object.entries(DEPARTMENTS)) {
  assert(`dept ${key} has types[]`, Array.isArray(dp.types) && dp.types.length > 0, { key });
  assert(`dept ${key} has phone`, Boolean(dp.phone), { key });
}

/* ---------- итог ---------- */
console.log(`\n\nПройдено: ${passed}  Провалено: ${failed}`);
if (failed > 0) {
  console.log('\nПровалы:');
  for (const f of failures) {
    console.log(` - ${f.name}`);
    console.log(`   ${JSON.stringify(f.details)}`);
  }
  process.exit(1);
}
process.exit(0);
