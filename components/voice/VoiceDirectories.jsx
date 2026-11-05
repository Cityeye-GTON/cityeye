'use client';

import { useState } from 'react';
import { saveVoiceService, saveVoiceTopic } from '../../lib/client/api';

const FIELD = 'rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text';
const SAVE_BUTTON =
  'min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover disabled:opacity-50';

function useSave(onDone) {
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
      setError(saveError.message || 'Не удалось сохранить');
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

function ServiceFields({ name, days, setName, setDays }) {
  return (
    <>
      <input
        aria-label="Название службы"
        required
        maxLength={100}
        placeholder="Название службы"
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={`${FIELD} min-w-0 flex-1 basis-48`}
      />
      <span className="flex items-center gap-2 text-[13px] text-city-muted">
        <input
          aria-label={`Срок службы ${name}, дней`}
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
        дн.
      </span>
    </>
  );
}

function ServiceRow({ direction, service, roleId, onDone }) {
  const [name, setName] = useState(service.name);
  const [days, setDays] = useState(String(service.deadline_days));
  const { busy, error, run } = useSave(onDone);
  const dirty = name.trim() !== service.name || Number(days) !== service.deadline_days;

  return (
    <li className="py-2">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(() =>
            saveVoiceService(
              direction.slug,
              { id: service.id, name, deadline_days: Number(days) },
              roleId,
            ),
          );
        }}
      >
        <ServiceFields name={name} days={days} setName={setName} setDays={setDays} />
        <button type="submit" disabled={busy || !dirty} className={SAVE_BUTTON}>
          Сохранить
        </button>
      </form>
      <RowError>{error}</RowError>
    </li>
  );
}

function AddService({ direction, roleId, onDone }) {
  const [name, setName] = useState('');
  const [days, setDays] = useState('14');
  const { busy, error, run } = useSave(onDone);

  return (
    <div className="mt-3 border-t border-city-border pt-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(() =>
            saveVoiceService(direction.slug, { name, deadline_days: Number(days) }, roleId),
          );
          if (done) setName('');
        }}
      >
        <ServiceFields name={name} days={days} setName={setName} setDays={setDays} />
        <button type="submit" disabled={busy || !name.trim()} className={SAVE_BUTTON}>
          Добавить
        </button>
      </form>
      <RowError>{error}</RowError>
    </div>
  );
}

function ServiceSelect({ services, topicName, value, onChange }) {
  return (
    <select
      aria-label={topicName ? `Служба для темы ${topicName}` : 'Служба'}
      required
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${FIELD} min-w-0 flex-1 basis-48`}
    >
      <option value="">Выберите службу</option>
      {services.map((service) => (
        <option key={service.id} value={service.id}>
          {service.name}
        </option>
      ))}
    </select>
  );
}

function TopicRow({ direction, topic, services, roleId, onDone }) {
  const [name, setName] = useState(topic.name);
  const [serviceId, setServiceId] = useState(topic.service_id);
  const { busy, error, run } = useSave(onDone);
  const dirty = name.trim() !== topic.name || serviceId !== topic.service_id;

  const save = (isActive) =>
    run(() =>
      saveVoiceTopic(
        direction.slug,
        { id: topic.id, name, service_id: serviceId, is_active: isActive },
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
        <input
          aria-label="Название темы"
          required
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={`${FIELD} min-w-0 flex-1 basis-48 ${topic.is_active ? '' : 'text-city-muted'}`}
        />
        <ServiceSelect
          services={services}
          topicName={topic.name}
          value={serviceId}
          onChange={setServiceId}
        />
        <button type="submit" disabled={busy || !dirty} className={SAVE_BUTTON}>
          Сохранить
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => save(!topic.is_active)}
          className={SAVE_BUTTON}
        >
          {topic.is_active ? 'Выключить' : 'Включить'}
        </button>
      </form>
      {!topic.is_active && (
        <p className="mt-1 text-[12px] text-city-muted">
          Выключена: не предлагается в формах и в боте, история сохраняется.
        </p>
      )}
      <RowError>{error}</RowError>
    </li>
  );
}

function AddTopic({ direction, services, roleId, onDone }) {
  const [name, setName] = useState('');
  const [serviceId, setServiceId] = useState('');
  const { busy, error, run } = useSave(onDone);

  return (
    <div className="mt-3 border-t border-city-border pt-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(() =>
            saveVoiceTopic(direction.slug, { name, service_id: serviceId }, roleId),
          );
          if (done) {
            setName('');
            setServiceId('');
          }
        }}
      >
        <input
          aria-label="Название новой темы"
          required
          maxLength={100}
          placeholder="Название темы"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={`${FIELD} min-w-0 flex-1 basis-48`}
        />
        <ServiceSelect services={services} value={serviceId} onChange={setServiceId} />
        <button type="submit" disabled={busy || !name.trim() || !serviceId} className={SAVE_BUTTON}>
          Добавить
        </button>
      </form>
      <RowError>{error}</RowError>
    </div>
  );
}

/** Services with their deadlines, and which service each topic goes to. */
export function VoiceDirectories({ direction, overview, roleId, refresh }) {
  const props = { direction, roleId, onDone: refresh };

  return (
    <>
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">Службы и сроки</h2>
        <p className="mt-1 text-[13px] text-city-muted">
          Срок считается с момента, когда появилась системная проблема. Уже открытые проблемы
          сохраняют свой срок.
        </p>
        <ul className="mt-2 divide-y divide-city-border">
          {overview.services.map((service) => (
            <ServiceRow key={service.id} service={service} {...props} />
          ))}
        </ul>
        <AddService {...props} />
      </section>
      <section className="rounded-xl border border-city-border bg-white p-4">
        <h2 className="text-[14px] font-semibold text-city-text">Темы</h2>
        <p className="mt-1 text-[13px] text-city-muted">
          Новые системные проблемы по теме получает выбранная служба. Уже открытые остаются у
          прежней.
        </p>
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
