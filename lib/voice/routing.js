/**
 * «Кому передавать»: who may see and change the rules «тема + район → служба»,
 * and how one cell of the table reads. Pure, for the route, the screen and tests.
 */

// «Настройки» is akimat's screen. The database checks the same before a change.
export const ROUTING_ROLES = ['akimat'];

const NOT_ALLOWED = 'Менять настройки может только ответственный сотрудник';
// Rules have no demo copy: they route real residents' problems.
const NO_DEMO = 'В демо-режиме правила передачи не меняются';

/** null when the actor may go on, else `{status, error}`. Demo visitors may look, never change. */
export function routingRefusal(actor, { reading = false } = {}) {
  if (!ROUTING_ROLES.includes(actor?.role)) return { status: 403, error: NOT_ALLOWED };
  if (!reading && actor?.viaDemo) return { status: 403, error: NO_DEMO };
  return null;
}

/**
 * One cell. `value` is the rule's service id or null (no rule: the topic's
 * service). The default reads «по теме …» first, so a cut-off cell still
 * says it; the full service name is in `title`.
 */
export function routingCell({ value, topicService, services, t, name }) {
  const chosen = value ? (services ?? []).find((service) => service.id === value) : null;
  const topicName = topicService ? name(topicService) : null;
  return {
    isRule: Boolean(value),
    defaultLabel: t('routing.default', { name: topicName ?? t('routing.noService') }),
    title: chosen
      ? t('routing.ruleTitle', { name: name(chosen) })
      : t('routing.defaultTitle', { name: topicName ?? t('routing.noService') }),
  };
}
