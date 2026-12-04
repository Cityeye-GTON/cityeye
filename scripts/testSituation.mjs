#!/usr/bin/env node
/** Tests for the situation center figures. Run: node scripts/testSituation.mjs */
import {
  computeVoiceSituation,
  computeWasteSituation,
  describeEvent,
} from '../lib/server/situation.js';
import { STAFF_MESSAGES } from '../lib/i18n/staffMessages.js';
import { HOUSEKEEPING_RULES } from '../lib/server/situationRead.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const now = Date.parse('2026-11-28T12:00:00Z');
const ago = (days) => new Date(now - days * DAY).toISOString();
const agoH = (h) => new Date(now - h * HOUR).toISOString();
const ahead = (days) => new Date(now + days * DAY).toISOString();

const services = [
  { id: 's1', name: 'Водоканал' },
  { id: 's2', name: 'Электросети' },
  { id: 's3', name: 'Дороги' },
];
const districts = [
  { id: 'd1', name: 'Центральный' },
  { id: 'd2', name: 'Северный' },
];
const topics = [{ id: 't1', name: 'Нет воды' }];
const base = { appeals: [], services, districts, topics, events: [] };

const problem = (id, over = {}) => ({
  id,
  status: 'open',
  due_at: ahead(2),
  resolved_at: null,
  created_at: ago(5),
  appeal_count: 1,
  service_id: 's1',
  district_id: 'd1',
  topic_id: 't1',
  ...over,
});

console.log('Voice: empty');
{
  const r = computeVoiceSituation(
    { problems: [], appeals: [], services: [], districts: [], topics: [], events: [] },
    { now },
  );
  assert(r.kpi.open === 0 && r.kpi.overdue === 0 && r.kpi.systemic === 0, 'zero counts');
  assert(r.kpi.new_appeals_7d.value === 0 && r.kpi.new_appeals_7d.prev === 0, 'appeals 0/0');
  assert(r.kpi.resolved_7d.value === 0, 'resolved 0');
  assert(r.kpi.avg_days_30d === null, 'no resolved -> average null, not 0');
  assert(
    r.hot.length === 0 &&
      r.services.length === 0 &&
      r.districts.length === 0 &&
      r.events.length === 0,
    'empty lists',
  );
  assert(!/NaN|Infinity/.test(JSON.stringify(r)), 'no NaN or Infinity');
  const r2 = computeVoiceSituation(undefined, { now });
  assert(r2.kpi.open === 0, 'undefined input does not throw');
}

console.log('Voice: open, overdue, hot');
{
  const problems = [
    problem('a', { due_at: ago(3), appeal_count: 2 }),
    problem('b', { due_at: ahead(2), appeal_count: 7 }),
  ];
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(r.kpi.open === 2, 'open 2');
  assert(r.kpi.overdue === 1, 'overdue 1');
  assert(r.kpi.systemic === 1, 'systemic counts appeal_count >= 5');
  assert(r.hot[0].id === 'a' && r.hot[0].overdue_days === 3, 'overdue first with overdue_days 3');
  assert(r.hot[0].due_in_days === undefined, 'overdue has no due_in_days');
  assert(r.hot[1].id === 'b' && r.hot[1].due_in_days === 2, 'second has due_in_days 2');
  assert(
    r.hot[0].topic === 'Нет воды' &&
      r.hot[0].service === 'Водоканал' &&
      r.hot[0].district === 'Центральный',
    'names resolved',
  );
  assert(r.hot[0].appeal_count === 2, 'appeal_count passed');
}

console.log('Voice: hot is capped at 5');
{
  const problems = Array.from({ length: 9 }, (_, i) => problem(`p${i}`, { due_at: ago(i + 1) }));
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(r.hot.length === 5, 'hot <= 5');
  assert(r.hot[0].overdue_days === 9, 'most overdue first');
}

console.log('Voice: dismissed');
{
  const problems = [
    problem('x', { status: 'dismissed', due_at: ago(4), resolved_at: ago(1), appeal_count: 9 }),
    problem('y', { status: 'resolved', resolved_at: ago(1) }),
  ];
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(
    r.kpi.open === 0 && r.kpi.overdue === 0 && r.kpi.systemic === 0,
    'dismissed not open, not overdue, not systemic',
  );
  assert(r.kpi.resolved_7d.value === 1, 'dismissed not in resolved_7d');
  assert(r.hot.length === 0, 'dismissed not hot');
  const sv = r.services.find((s) => s.name === 'Водоканал');
  assert(sv.resolved_30d === 1 && sv.overdue === 0, 'dismissed not in service rating');
}

console.log('Voice: 7-day comparison');
{
  const problems = [
    problem('r1', { status: 'resolved', resolved_at: ago(1), created_at: ago(3) }),
    problem('r2', { status: 'resolved', resolved_at: ago(6), created_at: ago(10) }),
    problem('r3', { status: 'resolved', resolved_at: ago(9), created_at: ago(12) }),
    problem('r4', { status: 'resolved', resolved_at: ago(20), created_at: ago(22) }),
  ];
  const appeals = [
    { created_at: ago(1), district_id: 'd1' },
    { created_at: ago(2), district_id: 'd1' },
    { created_at: ago(10), district_id: 'd2' },
    { created_at: ago(40), district_id: 'd2' },
  ];
  const r = computeVoiceSituation({ ...base, problems, appeals }, { now });
  assert(r.kpi.resolved_7d.value === 2 && r.kpi.resolved_7d.prev === 1, 'resolved_7d 2 vs 1');
  assert(r.kpi.new_appeals_7d.value === 2 && r.kpi.new_appeals_7d.prev === 1, 'appeals 7d 2 vs 1');
  const d1 = r.districts.find((d) => d.name === 'Центральный');
  const d2 = r.districts.find((d) => d.name === 'Северный');
  assert(d1.appeals_30d === 2 && d2.appeals_30d === 1, 'appeals_30d per district');
}

console.log('Voice: average days');
{
  const problems = [2, 4, 6].map((d, i) =>
    problem(`v${i}`, {
      status: 'resolved',
      created_at: ago(10),
      resolved_at: new Date(now - 10 * DAY + d * DAY).toISOString(),
    }),
  );
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(r.kpi.avg_days_30d === 4, 'average 4.0');
}

console.log('Voice: services');
{
  const problems = [
    problem('a', {
      service_id: 's1',
      status: 'resolved',
      created_at: ago(6),
      due_at: ago(1),
      resolved_at: ago(2),
    }),
    problem('b', {
      service_id: 's1',
      status: 'resolved',
      created_at: ago(6),
      due_at: ago(4),
      resolved_at: ago(2),
    }),
    problem('c', { service_id: 's2', due_at: ago(2) }),
    problem('d', { service_id: 's2', due_at: ago(1) }),
    problem('e', { service_id: 's3', due_at: ago(1) }),
  ];
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(
    r.services[0].name === 'Электросети' && r.services[0].overdue === 2,
    'more overdue ranks higher',
  );
  const s1 = r.services.find((s) => s.name === 'Водоканал');
  assert(s1.on_time_pct === 50 && s1.resolved_30d === 2, 'on_time_pct 50');
  const s2 = r.services.find((s) => s.name === 'Электросети');
  assert(s2.on_time_pct === null, 'no resolved -> on_time_pct null');
  assert(s2.avg_days_30d === null, 'no resolved -> service average null');
}

console.log('Voice: missing district or service');
{
  const problems = [
    problem('n1', { district_id: null, due_at: ago(1) }),
    problem('n2', { service_id: null }),
    problem('n3', { district_id: 'gone', service_id: 'gone' }),
  ];
  const r = computeVoiceSituation({ ...base, problems }, { now });
  assert(r.kpi.open === 3, 'none lost');
  const nd = r.districts.find((d) => d.name === 'Без района');
  assert(Boolean(nd), 'Без района row exists');
  assert(nd.open === 2 && nd.overdue === 1, 'Без района counts both unknown districts');
  assert(r.districts.find((d) => d.name === 'Центральный').open === 1, 'known district counted');
  const ns = r.services.find((s) => s.name === 'Без службы');
  assert(
    ns && ns.overdue === 0 && r.services.find((s) => s.name === 'Водоканал').overdue === 1,
    'Без службы row exists',
  );
  const hotNames = r.hot.map((h) => `${h.district}|${h.service}`);
  assert(
    hotNames.includes('Без района|Водоканал') && hotNames.includes('Центральный|Без службы'),
    'hot falls back to labels',
  );
}

console.log('Waste');
const site = (id, over = {}) => ({
  id,
  code: `K-${id}`,
  address: `ул. ${id}, 1`,
  is_active: true,
  current_status: 'clean',
  status_at: agoH(50),
  ...over,
});
const task = (id, siteId, over = {}) => ({
  id,
  site_id: siteId,
  status: 'open',
  due_at: ahead(1),
  created_at: agoH(10),
  closed_at: null,
  ...over,
});
{
  const e = computeWasteSituation({ sites: [], tasks: [], reports: [], events: [] }, { now });
  assert(
    e.kpi.overflowing === 0 && e.kpi.tasks_open === 0 && e.kpi.tasks_overdue === 0,
    'empty zeros',
  );
  assert(e.kpi.closed_24h.value === 0 && e.kpi.closed_24h.prev === 0, 'closed_24h 0/0');
  assert(
    e.kpi.avg_close_hours_30d === null && e.kpi.on_time_pct_30d === null,
    'avg null, on-time null',
  );
  assert(e.kpi.stale_sites === 0, 'no sites -> stale_sites 0');
  assert(e.hot.length === 0 && e.sites.length === 0, 'empty lists');
  assert(computeWasteSituation(undefined, { now }).kpi.tasks_open === 0, 'undefined input ok');

  const sites = [
    site('A', { current_status: 'overflowing', status_at: agoH(30) }),
    site('B', { current_status: 'overflowing', status_at: agoH(8) }),
    site('C'),
    site('D', { is_active: false, current_status: 'overflowing' }),
  ];
  const tasks = [
    task('t1', 'A', { due_at: agoH(5) }),
    task('t2', 'C', { status: 'needs_review', due_at: ahead(1) }),
    task('t3', 'C', {
      status: 'done',
      created_at: agoH(20),
      due_at: agoH(10),
      closed_at: agoH(12),
    }),
    task('t4', 'C', {
      status: 'done',
      created_at: agoH(40),
      due_at: agoH(30),
      closed_at: agoH(35),
    }),
    task('t5', 'C', { status: 'done', created_at: ago(5), due_at: ago(4), closed_at: ago(3) }),
    task('t6', 'C', { status: 'done', created_at: ago(5), due_at: ago(4), closed_at: ago(4.5) }),
  ];
  const reports = [
    { site_id: 'A', status: 'overflowing', created_at: ago(2) },
    { site_id: 'A', status: 'overflowing', created_at: ago(9) },
    { site_id: 'A', status: 'full', created_at: ago(1) },
    { site_id: 'B', status: 'overflowing', created_at: ago(40) },
  ];
  const r = computeWasteSituation(
    { sites, tasks, reports, events: [], settings: { status_stale_hours: 48 } },
    { now },
  );
  assert(r.kpi.overflowing === 2, 'overflowing counts active sites only');
  assert(r.kpi.tasks_open === 2, 'open tasks (open + needs_review)');
  assert(r.kpi.tasks_overdue === 1, 'tasks_overdue 1');
  assert(r.hot[0].site === 'K-A' && r.hot[0].overdue_hours === 5, 'hot[0] overdue 5 hours');
  assert(r.hot[0].address === 'ул. A, 1', 'hot has address');
  assert(
    r.hot[1].site === 'K-B' && r.hot[1].since_hours === 8 && r.hot[1].overdue_hours === undefined,
    'overflowing without task after overdue',
  );
  assert(r.hot.length === 2, 'overflowing with a task is not listed twice');
  assert(r.kpi.closed_24h.value === 1 && r.kpi.closed_24h.prev === 1, 'closed_24h 1 vs 1');
  assert(r.kpi.on_time_pct_30d === 75, 'on_time 3 of 4 closed in 30d = 75');
  // closed in 30d: t3 8h, t4 5h, t5 48h, t6 12h -> 18.25 -> 18.3
  assert(r.kpi.avg_close_hours_30d === 18.3, 'avg close hours 18.3');
  assert(
    r.sites[0].code === 'K-A' && r.sites[0].overdue_tasks === 1,
    'sites ranked by overdue first',
  );
  assert(r.sites[0].overflow_reports_30d === 2, 'only overflow reports in 30d counted');
  const sc = r.sites.find((s) => s.code === 'K-C');
  assert(sc.tasks_30d === 5 && sc.on_time_pct === 75, 'site tasks_30d and on_time_pct');
  assert(
    r.sites.every((s) => s.code !== 'K-D'),
    'inactive site not rated',
  );
  console.log('Waste: freshness follows the map');
  const fresh = computeWasteSituation(
    {
      sites: [
        site('old', { current_status: 'overflowing', status_at: agoH(25) }),
        site('new', { current_status: 'overflowing', status_at: agoH(23) }),
        site('none', { current_status: null, status_at: null }),
        site('old2', { current_status: 'overflowing', status_at: agoH(30) }),
      ],
      tasks: [task('tOld', 'old', { due_at: agoH(2) })],
      reports: [],
      events: [],
      settings: { status_stale_hours: 24 },
    },
    { now },
  );
  assert(fresh.kpi.overflowing === 1, '25 h old with a 24 h limit is not counted, 23 h is');
  assert(fresh.kpi.stale_sites === 3, 'stale and status-less sites count as no fresh data');
  assert(
    fresh.hot.some((h) => h.site === 'K-old' && h.overdue_hours === 2),
    'overdue task on a stale site stays hot',
  );
  assert(
    fresh.hot
      .filter((h) => h.since_hours !== undefined)
      .map((h) => h.site)
      .join() === 'K-new',
    'only fresh overflowing sites are listed without a task',
  );
  const defaults = computeWasteSituation(
    {
      sites: [site('d', { current_status: 'overflowing', status_at: agoH(25) })],
      tasks: [],
      reports: [],
      events: [],
    },
    { now },
  );
  assert(
    defaults.kpi.overflowing === 0 && defaults.hot.length === 0,
    'no settings -> the map default of 24 h',
  );
  const only = computeWasteSituation(
    { sites: [site('Z')], tasks: [], reports: [], events: [] },
    { now },
  );
  assert(only.sites[0].on_time_pct === null, 'site without closed tasks -> null');
  const many = computeWasteSituation(
    {
      sites: Array.from({ length: 14 }, (_, i) => site(`m${i}`)),
      tasks: [],
      reports: [],
      events: [],
    },
    { now },
  );
  assert(many.sites.length === 10, 'sites capped at 10');
  const hotMany = computeWasteSituation(
    {
      sites: Array.from({ length: 9 }, (_, i) =>
        site(`h${i}`, { current_status: 'overflowing', status_at: agoH(1) }),
      ),
      tasks: [],
      reports: [],
      events: [],
    },
    { now },
  );
  assert(hotMany.hot.length === 5, 'waste hot <= 5');
}

console.log('Events');
{
  const known = describeEvent({
    created_at: ago(1),
    rule: 'problem_resolved',
    summary: 'secret name',
    details: { phone: '1' },
  });
  assert(
    known.at === ago(1) && typeof known.text === 'string' && known.text !== 'Событие системы',
    'known rule has caption',
  );
  assert(['alert', 'done', 'info'].includes(known.kind), 'kind is one of alert, done, info');
  const unknown = describeEvent({
    created_at: ago(2),
    rule: 'something_new',
    summary: 'x',
    details: { a: 1 },
  });
  assert(unknown.text === 'Событие системы', 'unknown rule -> Событие системы');
  assert(describeEvent({ rule: null }).text === 'Событие системы', 'missing rule ok');
  assert(!JSON.stringify([known, unknown]).includes('secret name'), 'summary is not echoed');
  for (const rule of ['task_overdue_escalates', 'problem_overdue_escalates']) {
    const named = describeEvent({
      created_at: ago(1),
      rule,
      details: { level: 2, level_name: 'Начальник отдела', cycle: 1, recipients: 1 },
    });
    assert(
      named.text === 'Срок истёк, сообщено: Начальник отдела' && named.kind === 'alert',
      `${rule}: level name in caption`,
    );
    const old = describeEvent({ created_at: ago(1), rule, details: {} });
    assert(old.text === 'Срок истёк, сообщено ответственному', `${rule}: old row neutral caption`);
    assert(!/эскалац|руководств|акимат/i.test(old.text + named.text), `${rule}: no old wording`);
    const flat = describeEvent({ rule, level_name: 'Начальник отдела' });
    assert(
      flat.text === 'Срок истёк, сообщено: Начальник отдела',
      `${rule}: selected level_name column`,
    );
    assert(
      old.text === STAFF_MESSAGES.ru['task.escalated'],
      `${rule}: journal and card pill say the same`,
    );
    const blank = describeEvent({ rule, details: { level_name: '   ' } });
    assert(blank.text === 'Срок истёк, сообщено ответственному', `${rule}: blank name -> neutral`);
  }
  // Topic checks and routing rules (AI intake and routing) read clearly.
  const topicCaptions = {
    topic_confirmed: 'Тема проверена',
    topic_changed: 'Тема изменена оператором',
    topic_auto_confirmed: 'Тема подтверждена автоматически по сроку',
  };
  for (const [rule, text] of Object.entries(topicCaptions)) {
    const row = describeEvent({ created_at: ago(1), rule, summary: 'тест текст жителя' });
    assert(row.text === text && row.kind === 'info', `${rule}: «${text}»`);
  }
  for (const rule of ['routing_rule_changed', 'ai_topic_suggested', 'topic_auto_confirm_failed']) {
    assert(HOUSEKEEPING_RULES.includes(rule), `${rule}: kept out of the feed`);
    assert(describeEvent({ rule }).text !== 'Событие системы', `${rule}: has a caption`);
  }
  const allTopicTexts = [
    ...Object.keys(topicCaptions),
    'routing_rule_changed',
    'ai_topic_suggested',
    'topic_auto_confirm_failed',
  ]
    .map((rule) => describeEvent({ rule }).text)
    .join(' ');
  assert(!/ИИ|нейросет|модел/i.test(allTopicTexts), 'topic and routing captions: no «ИИ»');
  const rows = Array.from({ length: 25 }, (_, i) => ({
    created_at: ago(i / 10),
    rule: 'status_stale',
    details: { x: 1 },
  }));
  const r = computeVoiceSituation({ ...base, problems: [], events: rows }, { now });
  assert(r.events.length === 20, 'events capped at 20');
  assert(
    r.events.every((e, i, a) => i === 0 || a[i - 1].at >= e.at),
    'newest first',
  );
}

console.log('No personal keys');
{
  const FORBIDDEN = /^(body|phone|chat_id|user_name|description|details)$/;
  const keys = (v, out = []) => {
    if (Array.isArray(v)) v.forEach((x) => keys(x, out));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        keys(x, out);
      }
    }
    return out;
  };
  const dirty = {
    body: 'b',
    phone: 'p',
    chat_id: 1,
    user_name: 'u',
    description: 'd',
    details: {},
  };
  const v = computeVoiceSituation(
    {
      ...base,
      problems: [problem('a', { ...dirty, due_at: ago(1) })],
      appeals: [{ created_at: ago(1), district_id: 'd1', ...dirty }],
      events: [{ created_at: ago(1), rule: 'problem_resolved', ...dirty }],
    },
    { now },
  );
  const w = computeWasteSituation(
    {
      sites: [site('A', { current_status: 'overflowing', ...dirty })],
      tasks: [task('t', 'A', { due_at: agoH(2), ...dirty })],
      reports: [{ site_id: 'A', status: 'overflowing', created_at: ago(1), ...dirty }],
      events: [{ created_at: ago(1), rule: 'task_assigned', ...dirty }],
    },
    { now },
  );
  assert(!keys(v).some((k) => FORBIDDEN.test(k)), 'voice answer has no personal keys');
  assert(!keys(w).some((k) => FORBIDDEN.test(k)), 'waste answer has no personal keys');
}

{
  console.log('\ndeterminism and null-safety');
  // Same due date and appeal count: the id decides, whatever the input order.
  const same = [problem('b', { due_at: ahead(1) }), problem('a', { due_at: ahead(1) })];
  const hotIds = (rows) =>
    computeVoiceSituation({ ...base, problems: rows }, { now }).hot.map((h) => h.id);
  assert(hotIds(same).join() === 'a,b', 'hot tie is broken by id');
  assert(hotIds([...same].reverse()).join() === 'a,b', 'hot order does not depend on input order');

  const nullName = computeVoiceSituation(
    {
      ...base,
      services: [...services, { id: 's9', name: null }],
      districts: [...districts, { id: 'd9', name: null }],
      problems: [problem('x')],
    },
    { now },
  );
  assert(
    nullName.services.length >= 4 && nullName.districts.length >= 3,
    'null names do not throw',
  );

  const siteRows = [
    {
      id: 'z',
      code: null,
      address: 'a',
      is_active: true,
      current_status: 'clean',
      status_at: null,
    },
    { id: 'y', code: 'B', address: 'a', is_active: true, current_status: 'clean', status_at: null },
    { id: 'x', code: 'B', address: 'a', is_active: true, current_status: 'clean', status_at: null },
  ];
  const ranked = computeWasteSituation(
    { sites: siteRows, tasks: [], reports: [], events: [] },
    { now },
  );
  assert(ranked.sites.length === 3, 'null site code does not throw');
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll situation checks passed');
