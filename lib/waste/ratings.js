/** Who keeps to deadlines. Plain counting, so anyone can check a figure by hand. */

const MS_PER_HOUR = 3_600_000;

function share(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** One row per carrier with assigned tasks, best record first. */
export function rateCarriers(tasks, carriers, now = Date.now()) {
  const names = new Map((carriers ?? []).map((item) => [item.id, item.name]));
  const rows = new Map();
  for (const task of tasks ?? []) {
    if (!task.assignee_id) continue;
    const row = rows.get(task.assignee_id) ?? {
      id: task.assignee_id,
      name: names.get(task.assignee_id) ?? null,
      finished: 0,
      onTime: 0,
      hours: 0,
      open: 0,
      overdue: 0,
    };
    if (task.after_photo_at) {
      row.finished += 1;
      if (Date.parse(task.after_photo_at) <= Date.parse(task.due_at)) row.onTime += 1;
      row.hours += (Date.parse(task.after_photo_at) - Date.parse(task.created_at)) / MS_PER_HOUR;
    } else if (task.status !== 'done') {
      row.open += 1;
      if (Date.parse(task.due_at) < now) row.overdue += 1;
    }
    rows.set(task.assignee_id, row);
  }
  return [...rows.values()]
    .map(({ hours, ...row }) => ({
      ...row,
      onTimePercent: share(row.onTime, row.finished),
      averageHours: row.finished > 0 ? Math.round((hours / row.finished) * 10) / 10 : null,
    }))
    .sort((a, b) => (b.onTimePercent ?? -1) - (a.onTimePercent ?? -1) || a.overdue - b.overdue);
}

/** One row per service with systemic problems, best record first. */
export function rateServices(problems, services, now = Date.now()) {
  const rows = new Map(
    (services ?? []).map((service) => [
      service.id,
      { id: service.id, service, resolved: 0, onTime: 0, open: 0, overdue: 0 },
    ]),
  );
  for (const problem of problems ?? []) {
    const row = rows.get(problem.service_id);
    if (!row) continue;
    if (problem.status === 'resolved') {
      row.resolved += 1;
      if (problem.resolved_at && Date.parse(problem.resolved_at) <= Date.parse(problem.due_at)) {
        row.onTime += 1;
      }
    } else {
      row.open += 1;
      if (Date.parse(problem.due_at) < now) row.overdue += 1;
    }
  }
  return [...rows.values()]
    .filter((row) => row.resolved + row.open > 0)
    .map((row) => ({ ...row, onTimePercent: share(row.onTime, row.resolved) }))
    .sort((a, b) => a.overdue - b.overdue || (b.onTimePercent ?? -1) - (a.onTimePercent ?? -1));
}
