/**
 * Figures for the leadership screen ("situation center"). Pure functions over
 * rows the caller has already read: no database, no network, so they run
 * anywhere (Cloudflare Workers included) and are tested on made-up rows.
 *
 * Nothing personal can leave this module: only counts, topic / service /
 * district names and site codes and addresses are copied into the answer.
 * Appeal texts, phones, chat ids, user names and journal `details` are never
 * read (except the overdue level name, see `describeEvent`).
 */

import { isStatusStale, siteLegendKey } from '../waste/rules.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const HOT_LIMIT = 5;
const SITES_LIMIT = 10;
const EVENTS_LIMIT = 20;
// A problem with this many appeals is systemic (same rule as the database).
const SYSTEMIC_APPEALS = 5;

const NO_DISTRICT = 'Без района';
const NO_SERVICE = 'Без службы';
const NO_TOPIC = 'Без темы';
const UNKNOWN_EVENT = 'Событие системы';

const time = (value) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};
const round1 = (n) => Math.round(n * 10) / 10;
const list = (value) => (Array.isArray(value) ? value : []);

function mean(values) {
  // No rows to average is «no data», not «zero days».
  return values.length === 0 ? null : round1(values.reduce((a, b) => a + b, 0) / values.length);
}

// null (not 0) when nothing was closed: "0% on time" would be a false alarm.
const percent = (part, total) => (total === 0 ? null : Math.round((part / total) * 100));

// Null-safe, deterministic text order (a missing name sorts as empty).
const compareText = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'ru');
const compareId = (a, b) => compareText(a?.id, b?.id);

const within = (at, from, to) => at !== null && at >= from && at < to;

// Overdue messages: rows written before the levels existed carry no level name.
const OVERDUE_NEUTRAL = 'Срок истёк, сообщено ответственному';
const OVERDUE_RULES = new Set(['task_overdue_escalates', 'problem_overdue_escalates']);
const LEVEL_NAME_MAX = 60;

/** Journal captions by `automation_log.rule`. Short, no personal data. */
const EVENT_CAPTIONS = {
  // voice
  appeal_joins_problem: ['info', 'Новое обращение присоединено к проблеме'],
  systemic_problem_created: ['alert', 'Появилась системная проблема'],
  problem_resolved: ['done', 'Проблема решена'],
  problem_resolved_notifies: ['info', 'Жителям отправлено уведомление о решении'],
  problem_overdue_escalates: ['alert', OVERDUE_NEUTRAL],
  problem_updated: ['info', 'Проблема обновлена'],
  problem_dismissed: ['info', 'Проблема закрыта без работ'],
  resident_says_unsolved: ['alert', 'Житель сообщил, что проблема не решена'],
  resident_reopened: ['alert', 'Обращение открыто повторно'],
  extension_requested: ['info', 'Запрошен перенос срока'],
  extension_decided: ['info', 'Решение по переносу срока'],
  leader_instruction: ['info', 'Поручение руководителя'],
  manual_review: ['info', 'Проверка сотрудником'],
  employee_confirms_close: ['done', 'Сотрудник подтвердил закрытие'],
  // waste
  overflow_creates_task: ['alert', 'Переполнение площадки, создано задание'],
  photo_check_routes_task: ['info', 'Фото проверено, задание направлено дальше'],
  task_overdue_escalates: ['alert', OVERDUE_NEUTRAL],
  task_assigned: ['info', 'Задание назначено'],
  task_taken: ['info', 'Задание взято в работу'],
  task_notifies_carrier: ['info', 'Перевозчику отправлено задание'],
  task_deadline_reminder: ['info', 'Напоминание о сроке задания'],
  site_cleaned_notifies: ['done', 'Площадка убрана'],
  site_repeat_overflow: ['alert', 'Повторное переполнение площадки'],
  status_stale: ['info', 'Состояние площадки давно не обновлялось'],
  sites_import: ['info', 'Загружен список площадок'],
  // team and settings
  daily_digest: ['info', 'Отправлена ежедневная сводка'],
  member_changed: ['info', 'Изменён состав участников'],
  settings_changed: ['info', 'Изменены настройки направления'],
  routing_rule_changed: ['info', 'Изменено, какой службе передавать проблемы'],
  // topic check of appeals written in the resident's own words
  ai_topic_suggested: ['info', 'Тема обращения предложена по тексту'],
  topic_confirmed: ['info', 'Тема проверена'],
  topic_changed: ['info', 'Тема изменена оператором'],
  topic_auto_confirmed: ['info', 'Тема подтверждена автоматически по сроку'],
  topic_auto_confirm_failed: ['info', 'Обращение не передано после проверки темы'],
  service_saved: ['info', 'Обновлён справочник служб'],
  topic_saved: ['info', 'Обновлён справочник тем'],
  telegram_connected: ['info', 'Подключён Telegram'],
  ticket_notify_failed: ['info', 'Уведомление жителю не доставлено'],
};

/**
 * One journal row -> `{at, kind, text}`. `summary` and `details` are not
 * copied; the only value read from `details` is the overdue level name (a
 * job title set in the direction settings, never a person).
 */
export function describeEvent(row) {
  const known = EVENT_CAPTIONS[row?.rule];
  let [kind, text] = known ?? ['info', UNKNOWN_EVENT];
  if (OVERDUE_RULES.has(row?.rule)) {
    const name = row?.level_name ?? row?.details?.level_name;
    const clean = typeof name === 'string' ? name.trim().slice(0, LEVEL_NAME_MAX) : '';
    if (clean) text = `Срок истёк, сообщено: ${clean}`;
  }
  return { at: row?.created_at ?? row?.at ?? null, kind, text };
}

function describeEvents(events) {
  return list(events)
    .map(describeEvent)
    .sort((a, b) => (time(b.at) ?? 0) - (time(a.at) ?? 0))
    .slice(0, EVENTS_LIMIT);
}

const byName = (rows) => new Map(list(rows).map((row) => [row.id, row.name]));

/**
 * Voice (district appeals). `problems` rows: status, due_at, resolved_at,
 * created_at, appeal_count, service_id, district_id, topic_id (id for hot).
 * `appeals` rows: created_at, district_id. `events`: automation_log rows
 * (created_at, rule).
 */
export function computeVoiceSituation(input, { now = Date.now() } = {}) {
  const { problems, appeals, services, districts, topics, events } = input ?? {};
  const week = now - 7 * DAY_MS;
  const prevWeek = week - 7 * DAY_MS;
  const month = now - 30 * DAY_MS;

  // «Закрыто без работ» is neither open nor solved: leave it out of everything.
  const live = list(problems).filter((p) => p.status !== 'dismissed');
  const open = live.filter((p) => p.status === 'open');
  const resolved = live.filter((p) => p.status === 'resolved');

  const isOverdue = (p) => {
    const due = time(p.due_at);
    return due !== null && due < now;
  };
  const resolvedBetween = (from, to) =>
    resolved.filter((p) => within(time(p.resolved_at), from, to));
  const resolved30 = resolvedBetween(month, now + 1);
  const days = (p) => (time(p.resolved_at) - time(p.created_at)) / DAY_MS;
  const onTime = (p) => time(p.due_at) !== null && time(p.resolved_at) <= time(p.due_at);

  const appealsBetween = (from, to) =>
    list(appeals).filter((a) => within(time(a.created_at), from, to)).length;

  const serviceNames = byName(services);
  const districtNames = byName(districts);
  const topicNames = byName(topics);
  const serviceName = (id) => serviceNames.get(id) ?? NO_SERVICE;
  const districtName = (id) => districtNames.get(id) ?? NO_DISTRICT;

  const hot = open
    .map((p) => ({ p, due: time(p.due_at) }))
    .sort((a, b) => {
      const ao = a.due !== null && a.due < now;
      const bo = b.due !== null && b.due < now;
      if (ao !== bo) return ao ? -1 : 1;
      // Overdue: the longest overdue first. Not yet due: the nearest first.
      // A problem without a date goes last.
      if (a.due === null || b.due === null) return a.due === null ? (b.due === null ? 0 : 1) : -1;
      if (a.due !== b.due) return a.due - b.due;
      return (b.p.appeal_count ?? 0) - (a.p.appeal_count ?? 0) || compareId(a.p, b.p);
    })
    .slice(0, HOT_LIMIT)
    .map(({ p, due }) => {
      const row = {
        id: p.id,
        topic: topicNames.get(p.topic_id) ?? NO_TOPIC,
        district: districtName(p.district_id),
        service: serviceName(p.service_id),
      };
      if (due !== null && due < now)
        row.overdue_days = Math.max(1, Math.floor((now - due) / DAY_MS));
      else if (due !== null) row.due_in_days = Math.max(0, Math.ceil((due - now) / DAY_MS));
      row.appeal_count = p.appeal_count ?? 0;
      return row;
    });

  // Rating of services: every known service, plus «Без службы» only if used.
  const serviceRow = (name, matches) => {
    const done = resolved30.filter(matches);
    const mine = open.filter(matches);
    return {
      name,
      resolved_30d: done.length,
      on_time_pct: percent(done.filter(onTime).length, done.length),
      overdue: mine.filter(isOverdue).length,
      avg_days_30d: mean(done.map(days)),
    };
  };
  const known = new Set(serviceNames.keys());
  const serviceRows = [...serviceNames].map(([id, name]) =>
    serviceRow(name, (p) => p.service_id === id),
  );
  if (live.some((p) => !known.has(p.service_id))) {
    serviceRows.push(serviceRow(NO_SERVICE, (p) => !known.has(p.service_id)));
  }
  // The worse the service, the higher: overdue first, then the least solved.
  serviceRows.sort(
    (a, b) =>
      b.overdue - a.overdue || a.resolved_30d - b.resolved_30d || compareText(a.name, b.name),
  );

  const knownDistricts = new Set(districtNames.keys());
  const districtRow = (name, matches) => {
    const mine = open.filter(matches);
    return {
      name,
      appeals_30d: list(appeals)
        .filter((a) => matches({ district_id: a.district_id }))
        .filter((a) => within(time(a.created_at), month, now + 1)).length,
      open: mine.length,
      overdue: mine.filter(isOverdue).length,
    };
  };
  const districtRows = [...districtNames].map(([id, name]) =>
    districtRow(name, (x) => x.district_id === id),
  );
  const orphan = districtRow(NO_DISTRICT, (x) => !knownDistricts.has(x.district_id));
  if (orphan.open > 0 || orphan.appeals_30d > 0) districtRows.push(orphan);
  districtRows.sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.open - a.open ||
      b.appeals_30d - a.appeals_30d ||
      compareText(a.name, b.name),
  );

  return {
    kpi: {
      open: open.length,
      overdue: open.filter(isOverdue).length,
      new_appeals_7d: {
        value: appealsBetween(week, now + 1),
        prev: appealsBetween(prevWeek, week),
      },
      resolved_7d: {
        value: resolvedBetween(week, now + 1).length,
        prev: resolvedBetween(prevWeek, week).length,
      },
      avg_days_30d: mean(resolved30.filter((p) => time(p.created_at) !== null).map(days)),
      systemic: open.filter((p) => (p.appeal_count ?? 0) >= SYSTEMIC_APPEALS).length,
    },
    hot,
    services: serviceRows,
    districts: districtRows,
    events: describeEvents(events),
  };
}

/**
 * Waste (sites and tasks). `sites`: id, code, address, is_active,
 * current_status, status_at. `tasks`: id, site_id, status (open | needs_review
 * | done), due_at, created_at, closed_at. `reports`: site_id, status,
 * created_at. `events`: automation_log rows.
 */
export function computeWasteSituation(input, { now = Date.now() } = {}) {
  const { sites, tasks, reports, events, settings } = input ?? {};
  const day = now - DAY_MS;
  const prevDay = day - DAY_MS;
  const month = now - 30 * DAY_MS;

  const activeSites = list(sites).filter((s) => s.is_active !== false);
  const siteIds = new Set(activeSites.map((s) => s.id));
  const siteTasks = list(tasks).filter((t) => siteIds.has(t.site_id));
  const active = siteTasks.filter((t) => t.status !== 'done');
  const done = siteTasks.filter((t) => t.status === 'done');
  const done30 = done.filter((t) => within(time(t.closed_at), month, now + 1));

  const overdueBy = (t) => {
    const due = time(t.due_at);
    return due !== null && due < now ? now - due : 0;
  };
  const isOverdue = (t) => overdueBy(t) > 0;
  const onTime = (t) => time(t.due_at) !== null && time(t.closed_at) <= time(t.due_at);
  const hours = (t) => (time(t.closed_at) - time(t.created_at)) / HOUR_MS;
  const closedBetween = (from, to) =>
    done.filter((t) => within(time(t.closed_at), from, to)).length;

  // The same freshness rule as the cabinet map: an old status is «no fresh data».
  const noFresh = activeSites.filter((s) => siteLegendKey(s, settings, now) === 'stale');
  const overflowing = activeSites.filter(
    (s) => s.current_status === 'overflowing' && !isStatusStale(s, settings, now),
  );
  const withTask = new Set(active.map((t) => t.site_id));
  const siteById = new Map(activeSites.map((s) => [s.id, s]));

  const overdueHot = active
    .filter(isOverdue)
    .sort((a, b) => overdueBy(b) - overdueBy(a) || compareId(a, b))
    .map((t) => {
      const s = siteById.get(t.site_id);
      return {
        site: s.code,
        address: s.address,
        overdue_hours: Math.max(1, Math.floor(overdueBy(t) / HOUR_MS)),
      };
    });
  // An overflowing site that has no task yet comes after the overdue ones.
  const untasked = overflowing
    .filter((s) => !withTask.has(s.id))
    .map((s) => ({ s, at: time(s.status_at) }))
    .sort((a, b) => (a.at ?? now) - (b.at ?? now) || compareId(a.s, b.s))
    .map(({ s, at }) => ({
      site: s.code,
      address: s.address,
      since_hours: at === null ? 0 : Math.max(0, Math.floor((now - at) / HOUR_MS)),
    }));

  const siteRows = activeSites.map((s) => {
    const mine = siteTasks.filter((t) => t.site_id === s.id);
    const closed = mine.filter(
      (t) => within(time(t.closed_at), month, now + 1) && t.status === 'done',
    );
    const row = {
      code: s.code,
      address: s.address,
      overflow_reports_30d: list(reports).filter(
        (r) =>
          r.site_id === s.id &&
          r.status === 'overflowing' &&
          within(time(r.created_at), month, now + 1),
      ).length,
      tasks_30d: mine.filter((t) => within(time(t.created_at), month, now + 1)).length,
      overdue_tasks: mine.filter((t) => t.status !== 'done' && isOverdue(t)).length,
      on_time_pct: percent(closed.filter(onTime).length, closed.length),
    };
    return { id: s.id, row };
  });
  // The id is only a tiebreak (same code twice); it is not part of the answer.
  siteRows.sort(
    (a, b) =>
      b.row.overdue_tasks - a.row.overdue_tasks ||
      b.row.overflow_reports_30d - a.row.overflow_reports_30d ||
      compareText(a.row.code, b.row.code) ||
      compareText(a.id, b.id),
  );

  return {
    kpi: {
      overflowing: overflowing.length,
      stale_sites: noFresh.length,
      tasks_open: active.length,
      tasks_overdue: active.filter(isOverdue).length,
      closed_24h: { value: closedBetween(day, now + 1), prev: closedBetween(prevDay, day) },
      avg_close_hours_30d: mean(done30.filter((t) => time(t.created_at) !== null).map(hours)),
      on_time_pct_30d: percent(done30.filter(onTime).length, done30.length),
    },
    hot: [...overdueHot, ...untasked].slice(0, HOT_LIMIT),
    sites: siteRows.slice(0, SITES_LIMIT).map(({ row }) => row),
    events: describeEvents(events),
  };
}
