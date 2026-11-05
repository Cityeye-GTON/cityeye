'use client';

import { useState } from 'react';
import { saveVoiceService, saveVoiceTopic } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';

const FIELD = 'rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text';
const NAME_FIELD = `${FIELD} min-w-0 flex-1 basis-48`;
const SAVE_BUTTON =
  'min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover disabled:opacity-50';

function useSave(onDone) {
  const { errorText } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onDone?.();
      return true;
    } catch (saveError) {
      setError(errorText(saveError, 'common.saveFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, run };
}

function RowError({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-1 text-[13px] text-rose-700">
      {children}
    </p>
  );
}

function NameFields({ nameLabel, name, nameKk, setName, setNameKk }) {
  const { t } = useI18n();
  return (
    <>
      <input
        aria-label={nameLabel}
        required
        maxLength={100}
        placeholder={nameLabel}
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={NAME_FIELD}
      />
      <input
        aria-label={t('dir.nameKk')}
        lang="kk"
        maxLength={100}
        placeholder={t('dir.nameKk')}
        value={nameKk}
        onChange={(event) => setNameKk(event.target.value)}
        className={NAME_FIELD}
      />
    </>
  );
}

function DaysField({ name, days, setDays }) {
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-2 text-[13px] text-city-muted">
      <input
        aria-label={t('dir.serviceDays', { name })}
        type="number"
        inputMode="numeric"
        required
        min={1}
        max={365}
        step={1}
        value={days}
        onChange={(event) => setDays(event.target.value)}
        className={`${FIELD} w-20`}
      />
      {t('dir.daysUnit')}
    </span>
  );
}

function ServiceRow({ direction, service, roleId, onDone }) {
  const { t } = useI18n();
  const [name, setName] = useState(service.name);
  const [nameKk, setNameKk] = useState(service.name_kk ?? '');
  const [days, setDays] = useState(String(service.deadline_days));
  const { busy, error, run } = useSave(onDone);
  const dirty =
    name.trim() !== service.name ||
    nameKk.trim() !== (service.name_kk ?? '') ||
    Number(days) !== service.deadline_days;

  return (
    <li className="py-2">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(() =>
            saveVoiceService(
              direction.slug,
              { id: service.id, name, name_kk: nameKk, deadline_days: Number(days) },
              roleId,
            ),
          );
        }}
      >
        <NameFields
          nameLabel={t('dir.serviceName')}
          name={name}
          nameKk={nameKk}
          setName={setName}
          setNameKk={setNameKk}
        />
        <DaysField name={name} days={days} setDays={setDays} />
        <button type="submit" disabled={busy || !dirty} className={SAVE_BUTTON}>
          {t('common.save')}
        </button>
      </form>
      <RowError>{error}</RowError>
    </li>
  );
}

function AddService({ direction, roleId, onDone }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [nameKk, setNameKk] = useState('');
  const [days, setDays] = useState('14');
  const { busy, error, run } = useSave(onDone);

  return (
    <div className="mt-3 border-t border-city-border pt-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(() =>
            saveVoiceService(
              direction.slug,
              { name, name_kk: nameKk, deadline_days: Number(days) },
              roleId,
            ),
          );
          if (done) {
            setName('');
            setNameKk('');
          }
        }}
      >
        <NameFields
          nameLabel={t('dir.serviceName')}
          name={name}
          nameKk={nameKk}
          setName={setName}
          setNameKk={setNameKk}
        />
        <DaysField name={name} days={days} setDays={setDays} />
        <button type="submit" disabled={busy || !name.trim()} className={SAVE_BUTTON}>
          {t('common.add')}
        </button>
      </form>
      <RowError>{error}</RowError>
    </div>
  );
}

function ServiceSelect({ services, topicName, value, onChange }) {
  const { t, localized } = useI18n();
  return (
    <select
      aria-label={topicName ? t('dir.serviceFor', { name: topicName }) : t('dir.service')}
      required
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={NAME_FIELD}
    >
      <option value="">{t('dir.chooseService')}</option>
      {services.map((service) => (
        <option key={service.id} value={service.id}>
          {localized(service, 'name')}
        </option>
      ))}
    </select>
  );
}

function TopicRow({ direction, topic, services, roleId, onDone }) {
  const { t, localized } = useI18n();
  const [name, setName] = useState(topic.name);
  const [nameKk, setNameKk] = useState(topic.name_kk ?? '');
  const [serviceId, setServiceId] = useState(topic.service_id);
  const { busy, error, run } = useSave(onDone);
  const dirty =
    name.trim() !== topic.name ||
    nameKk.trim() !== (topic.name_kk ?? '') ||
    serviceId !== topic.service_id;

  const save = (isActive) =>
    run(() =>
      saveVoiceTopic(
        direction.slug,
        { id: topic.id, name, name_kk: nameKk, service_id: serviceId, is_active: isActive },
        roleId,
      ),
    );

  return (
    <li className="py-2">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          save(topic.is_active);
        }}
      >
        <NameFields
          nameLabel={t('dir.topicName')}
          name={name}
          nameKk={nameKk}
          setName={setName}
          setNameKk={setNameKk}
        />
        <ServiceSelect
          services={services}
          topicName={localized(topic, 'name')}
          value={serviceId}
          onChange={setServiceId}
        />
        <button type="submit" disabled={busy || !dirty} className={SAVE_BUTTON}>
          {t('common.save')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => save(!topic.is_active)}
          className={SAVE_BUTTON}
        >
          {topic.is_active ? t('dir.disable') : t('dir.enable')}
        </button>
      </form>
      {!topic.is_active && (
        <p className="mt-1 text-[12px] text-city-muted">{t('dir.disabledNote')}</p>
      )}
      <RowError>{error}</RowError>
    </li>
  );
}

function AddTopic({ direction, services, roleId, onDone }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [nameKk, setNameKk] = useState('');
  const [serviceId, setServiceId] = useState('');
  const { busy, error, run } = useSave(onDone);

  return (
    <div className="mt-3 border-t border-city-border pt-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(() =>
            saveVoiceTopic(
              direction.slug,
              { name, name_kk: nameKk, service_id: serviceId },
              roleId,
            ),
          );
          if (done) {
            setName('');
            setNameKk('');
            setServiceId('');
          }
        }}
      >
        <NameFields
          nameLabel={t('dir.newTopic')}
          name={name}
          nameKk={nameKk}
          setName={setName}
          setNameKk={setNameKk}
        />
        <ServiceSelect services={services} value={serviceId} onChange={setServiceId} />
        <button type="submit" disabled={busy || !name.trim() || !serviceId} className={SAVE_BUTTON}>
          {t('common.add')}
        </button>
      </form>
      <RowError>{error}</RowError>
    </div>
  );
}

/** Services with their deadlines, and which service each topic goes to. */
export function VoiceDirectories({ direction, overview, roleId, refresh }) {
  const { t } = useI18n();
  const props = { direction, roleId, onDone: refresh };

  return (
    <>
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('dir.services')}</h2>
        <p className="mt-1 text-[13px] text-city-muted">{t('dir.servicesHelp')}</p>
        <ul className="mt-2 divide-y divide-city-border">
          {overview.services.map((service) => (
            <ServiceRow key={service.id} service={service} {...props} />
          ))}
        </ul>
        <AddService {...props} />
      </section>
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">{t('dir.topics')}</h2>
        <p className="mt-1 text-[13px] text-city-muted">{t('dir.topicsHelp')}</p>
        <ul className="mt-2 divide-y divide-city-border">
          {overview.topics.map((topic) => (
            <TopicRow key={topic.id} topic={topic} services={overview.services} {...props} />
          ))}
        </ul>
        <AddTopic services={overview.services} {...props} />
      </section>
    </>
  );
}
