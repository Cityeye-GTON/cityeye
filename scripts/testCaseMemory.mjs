#!/usr/bin/env node
/**
 * Юнит-тесты для caseMemory.js — агрегаты и правила роутинга.
 */

import { summarizeCaseHistory, deriveRoutingHints } from '../backend/src/caseMemory.js';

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

/* ---------- summarizeCaseHistory: пустой ---------- */
const empty = summarizeCaseHistory([]);
assert('empty: count=0', empty.count === 0);
assert('empty: median null', empty.median_hours === null);
assert('empty: dept null', empty.dept_mode === null);

/* ---------- summarizeCaseHistory: 5 кейсов, УГМ преобладает ---------- */
const sample = [
  { id: '1', hours_to_close: 20, responsible_dept: 'УГМ', similarity: 0.9 },
  { id: '2', hours_to_close: 24, responsible_dept: 'УГМ', similarity: 0.85 },
  { id: '3', hours_to_close: 18, responsible_dept: 'УГМ', similarity: 0.8 },
  { id: '4', hours_to_close: 40, responsible_dept: 'Алматыдортранс', similarity: 0.7 },
  { id: '5', hours_to_close: 22, responsible_dept: 'УГМ', similarity: 0.75 },
];
const s = summarizeCaseHistory(sample);
assert('count=5', s.count === 5);
assert('median=22', s.median_hours === 22);
assert('p75≈24', s.p75_hours === 24);
assert('dept_mode=УГМ', s.dept_mode === 'УГМ');
assert('dept_agreement=0.8', Math.abs(s.dept_agreement - 0.8) < 1e-9);
assert('top_similarity=0.9', s.top_similarity === 0.9);
assert('examples length 3', s.examples.length === 3);

/* ---------- фильтрация outlier hours ---------- */
const withOutlier = summarizeCaseHistory([
  { id: 'a', hours_to_close: 10, responsible_dept: 'X' },
  { id: 'b', hours_to_close: 12, responsible_dept: 'X' },
  { id: 'c', hours_to_close: 100000, responsible_dept: 'X' }, // мусор — откинется
]);
assert('outlier filtered: median uses only valid', withOutlier.median_hours === 11);

/* ---------- deriveRoutingHints ---------- */
// мало кейсов → нет выводов
const h1 = deriveRoutingHints(
  summarizeCaseHistory([
    { hours_to_close: 10, responsible_dept: 'X' },
    { hours_to_close: 10, responsible_dept: 'X' },
  ]),
  { slaHours: 24, primaryDepartment: 'KB Dept' },
);
assert('hints: <3 → no contradicts', h1.contradicts_kb === false);
assert('hints: <3 → no chronic', h1.chronic_backlog === false);

// хронический backlog
const h2 = deriveRoutingHints(
  summarizeCaseHistory([
    { hours_to_close: 50, responsible_dept: 'УГМ' },
    { hours_to_close: 55, responsible_dept: 'УГМ' },
    { hours_to_close: 60, responsible_dept: 'УГМ' },
    { hours_to_close: 45, responsible_dept: 'УГМ' },
  ]),
  { slaHours: 24, primaryDepartment: 'Управление городской мобильности' },
);
assert('hints: chronic backlog detected (median 52.5 > 24*1.5)', h2.chronic_backlog === true);

// эмпирия противоречит KB
const h3 = deriveRoutingHints(
  summarizeCaseHistory([
    { hours_to_close: 10, responsible_dept: 'Алматыдортранс' },
    { hours_to_close: 12, responsible_dept: 'Алматыдортранс' },
    { hours_to_close: 14, responsible_dept: 'Алматыдортранс' },
    { hours_to_close: 11, responsible_dept: 'Алматыдортранс' },
  ]),
  { slaHours: 24, primaryDepartment: 'Жасыл Алматы' },
);
assert('hints: contradicts KB', h3.contradicts_kb === true);
assert('hints: empirical_dept=Алматыдортранс', h3.empirical_dept === 'Алматыдортранс');

// KB и история согласны — не трогаем
const h4 = deriveRoutingHints(
  summarizeCaseHistory([
    { hours_to_close: 10, responsible_dept: 'Управление городской мобильности' },
    { hours_to_close: 12, responsible_dept: 'Управление городской мобильности' },
    { hours_to_close: 14, responsible_dept: 'Управление городской мобильности' },
    { hours_to_close: 11, responsible_dept: 'Управление городской мобильности' },
  ]),
  { slaHours: 24, primaryDepartment: 'Управление городской мобильности' },
);
assert('hints: agreement → no contradiction', h4.contradicts_kb === false);

console.log(`\n\nПройдено: ${passed}  Провалено: ${failed}`);
if (failed > 0) {
  for (const f of failures) console.log(` - ${f.name}`, f.details || '');
  process.exit(1);
}
