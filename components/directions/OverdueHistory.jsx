'use client';

import { useEffect, useState } from 'react';
import { getEscalationSteps } from '../../lib/client/api';
import { escalationStepLine } from '../../lib/directions/escalationLevels';
import { useI18n } from '../../lib/i18n/useI18n';

// Who may read the sent levels. Mirrors the server's read rights in
// app/api/directions/[slug]/escalation/route.js (STAFF_ROLES for waste,
// VOICE_READ_ROLES from lib/server/voiceActions.js for voice), which is a
// server module and cannot be imported here. Keep the two in step.
const READERS = {
  waste_task: ['inspector', 'akimat'],
  voice_problem: ['operator', 'service', 'akimat', 'leader'],
};

/**
 * Which overdue levels were told about this task or problem, in the current
 * cycle. Mounted only inside an open card, so a long list asks for nothing.
 */
export function OverdueHistory({ slug, entity, id, roleId, escalatedAt, formatTime }) {
  const { lang, t } = useI18n();
  const canRead = Boolean(slug && escalatedAt && READERS[entity]?.includes(roleId));
  const [state, setState] = useState({ key: null, steps: [], failed: false });
  const key = `${slug}|${entity}|${id}|${roleId}|${escalatedAt}`;

  useEffect(() => {
    if (!canRead) return undefined;
    let cancelled = false;
    getEscalationSteps(slug, entity, id, roleId)
      .then((steps) => {
        if (!cancelled) setState({ key, steps: Array.isArray(steps) ? steps : [], failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ key, steps: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [canRead, key, slug, entity, id, roleId]);

  if (!canRead || state.key !== key) return null;
  if (state.failed) {
    return <p className="mt-2 text-[13px] text-city-muted">{t('task.overdueHistoryFailed')}</p>;
  }
  if (state.steps.length === 0) return null;
  return (
    <div className="mt-3">
      <div className="text-[12px] font-medium text-city-muted">{t('task.overdueHistory')}</div>
      <ul className="mt-1 border-l-2 border-city-border pl-3">
        {state.steps.map((step) => (
          <li key={`${step.cycle}-${step.level}`} className="py-0.5 text-[13px] text-city-text">
            {escalationStepLine(step, lang, formatTime)}
          </li>
        ))}
      </ul>
    </div>
  );
}
