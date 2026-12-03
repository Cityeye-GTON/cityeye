'use client';

import { useCallback, useEffect, useState } from 'react';
import { getRoutingRules, setRoutingRule } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';
import { DIRECTION_DATA_CHANGED } from '../directions/useOverdueCount';
import { ErrorText } from './ProblemViews';

const cellKey = (topicId, districtId) => `${topicId}:${districtId}`;

function rulesMap(rules) {
  return Object.fromEntries(
    (rules ?? []).map((rule) => [cellKey(rule.topic_id, rule.district_id), rule.service_id]),
  );
}

/** One cell: the rule's service, or «служба темы» (empty value, shown grey). */
function RuleSelect({ id, label, value, topicService, services, canEdit, busy, onChange }) {
  const { t, localized } = useI18n();
  const isDefault = !value;
  const chosen = services.find((service) => service.id === value);
  const shown = chosen
    ? localized(chosen, 'name')
    : topicService
      ? t('routing.default', { name: localized(topicService, 'name') })
      : t('routing.defaultNone');
  return (
    <select
      id={id}
      aria-label={label}
      title={shown}
      value={value ?? ''}
      disabled={!canEdit || busy}
      onChange={(event) => onChange(event.target.value || null)}
      className={`min-h-11 w-full min-w-0 rounded-lg border border-city-border bg-white px-2 py-1.5 text-[13px] disabled:opacity-60 ${
        isDefault ? 'text-city-muted' : 'font-medium text-city-text'
      }`}
    >
      <option value="">
        {topicService
          ? t('routing.default', { name: localized(topicService, 'name') })
          : t('routing.defaultNone')}
      </option>
      {services.map((service) => (
        <option key={service.id} value={service.id}>
          {localized(service, 'name')} · {t('routing.days', { days: service.deadline_days })}
        </option>
      ))}
    </select>
  );
}

/**
 * «Кому передавать»: topics × districts → the service that gets new systemic
 * problems. A cell left on «служба темы» has no rule. Rules act on new
 * problems only; the database keeps open ones where they are.
 */
export function RoutingRules({ direction, roleId, canEdit }) {
  const { t, localized, errorText } = useI18n();
  const [data, setData] = useState(null);
  const [rules, setRules] = useState({});
  const [loadError, setLoadError] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getRoutingRules(direction.slug, roleId);
      setData(result);
      setRules(rulesMap(result.rules));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [direction.slug, roleId]);

  useEffect(() => {
    if (!canEdit) return undefined;
    // Runs when the role changes; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    window.addEventListener(DIRECTION_DATA_CHANGED, load);
    return () => window.removeEventListener(DIRECTION_DATA_CHANGED, load);
  }, [canEdit, load]);

  async function change(topic, district, serviceId) {
    const key = cellKey(topic.id, district.id);
    const before = rules[key] ?? null;
    if (before === serviceId) return;
    setBusyKey(key);
    setError(null);
    setSaved(false);
    setRules((current) => ({ ...current, [key]: serviceId }));
    try {
      await setRoutingRule(
        direction.slug,
        { topicId: topic.id, districtId: district.id, serviceId },
        roleId,
      );
      setSaved(true);
    } catch (saveError) {
      setRules((current) => ({ ...current, [key]: before }));
      setError(errorText(saveError, 'common.saveFailed'));
    } finally {
      setBusyKey(null);
    }
  }

  // Only akimat opens «Настройки»; the table is not shown to anyone else.
  if (!canEdit) return null;

  const topics = data?.topics ?? [];
  const districts = data?.districts ?? [];
  const services = data?.services ?? [];
  const serviceById = new Map(services.map((service) => [service.id, service]));
  const cellProps = (topic, district) => {
    const key = cellKey(topic.id, district.id);
    return {
      label: `${localized(topic, 'name')} — ${localized(district, 'name')}`,
      value: rules[key] ?? null,
      topicService: serviceById.get(topic.service_id),
      services,
      canEdit,
      busy: busyKey === key,
      onChange: (serviceId) => change(topic, district, serviceId),
    };
  };

  return (
    <section
      aria-labelledby="routing-rules-title"
      className="rounded-xl border border-city-border bg-white p-4"
    >
      <h2 id="routing-rules-title" className="text-[14px] font-semibold text-city-text">
        {t('routing.title')}
      </h2>
      <p className="mt-1 text-[13px] text-city-muted">{t('routing.help')}</p>
      {saved && (
        <p role="status" className="mt-2 text-[13px] text-emerald-700">
          {t('routing.saved')}
        </p>
      )}
      <ErrorText>{error}</ErrorText>

      {loadError && !data ? (
        <ErrorText>{t('routing.failed')}</ErrorText>
      ) : !data ? (
        <div className="mt-3 h-24 animate-pulse rounded-lg bg-city-surface2" aria-busy="true" />
      ) : topics.length === 0 || districts.length === 0 ? (
        <p className="mt-3 text-[14px] text-city-muted">{t('routing.empty')}</p>
      ) : (
        <>
          {/* Wide screens: topics down, districts across; the topic column stays put. */}
          <div className="mt-3 hidden overflow-x-auto rounded-lg border border-city-border md:block">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-city-surface2 text-left text-city-muted">
                  <th
                    scope="col"
                    className="sticky left-0 z-10 min-w-[180px] border-b border-r border-city-border bg-city-surface2 px-3 py-2 font-medium"
                  >
                    {t('routing.topic')} \ {t('routing.district')}
                  </th>
                  {districts.map((district) => (
                    <th
                      key={district.id}
                      scope="col"
                      className="min-w-[190px] border-b border-city-border px-2 py-2 font-medium"
                    >
                      {localized(district, 'name')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {topics.map((topic) => (
                  <tr key={topic.id} className="border-t border-city-border first:border-t-0">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-r border-city-border bg-white px-3 py-2 text-left font-medium text-city-text"
                    >
                      {localized(topic, 'name')}
                    </th>
                    {districts.map((district) => (
                      <td key={district.id} className="px-2 py-1.5 align-middle">
                        <RuleSelect
                          id={`routing-${topic.id}-${district.id}`}
                          {...cellProps(topic, district)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phones: a topic opens to a district per line. */}
          <div className="mt-3 flex flex-col gap-3 md:hidden">
            {topics.map((topic) => {
              const count = districts.filter(
                (district) => rules[cellKey(topic.id, district.id)],
              ).length;
              return (
                <details key={topic.id} className="rounded-lg border border-city-border">
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[14px] font-semibold text-city-text">
                    <span>{localized(topic, 'name')}</span>
                    {count > 0 && (
                      <span className="text-[12px] font-normal text-city-muted">
                        {t('routing.rulesCount', { n: count })}
                      </span>
                    )}
                  </summary>
                  <div className="flex flex-col gap-2 border-t border-city-border p-3">
                    {districts.map((district) => {
                      const id = `routing-m-${topic.id}-${district.id}`;
                      return (
                        <div key={district.id} className="grid gap-1">
                          <label htmlFor={id} className="text-[12px] text-city-muted">
                            {localized(district, 'name')}
                          </label>
                          <RuleSelect id={id} {...cellProps(topic, district)} />
                        </div>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
