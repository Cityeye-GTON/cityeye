'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { CheckCircle2, MapPin, Send } from 'lucide-react';
import { submitResidentAppeal } from '../../../lib/client/api';
import { useI18n } from '../../../lib/i18n/useI18n';
import { VoiceInput } from '../../VoiceInput';
import { publicText, rememberMyAppeal, topicLook } from './publicText';

const YandexMap = dynamic(() => import('../../YandexMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-city-surface2" />,
});

const MAX_TEXT = 2000;
const STREET_ZOOM = 12;

/**
 * The region view is too far out to put a point on a street. Start where most
 * appeals come from, close enough to see streets.
 */
function pickFormView(direction, cells = []) {
  const busiest = cells.reduce(
    (best, cell) => (!best || cell.count > best.count ? cell : best),
    null,
  );
  if (!busiest) {
    return { center: [direction.map_lat, direction.map_lng], zoom: direction.map_zoom };
  }
  return {
    center: [busiest.lat, busiest.lng],
    zoom: Math.max(direction.map_zoom ?? 0, STREET_ZOOM),
  };
}

function Section({ title, required, children }) {
  return (
    <section className="rounded-card border border-city-border bg-white p-4 sm:p-6">
      <h2 className="text-[15px] font-semibold text-city-text">
        {title}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-rose-600">
            *
          </span>
        )}
      </h2>
      {children}
    </section>
  );
}

function SentCard({ result, overview, onTrack, onAnother }) {
  const { lang, localized } = useI18n();
  const text = (key, params) => publicText(lang, key, params);
  const district = overview.districts.find((item) => item.name === result.district);
  const outcome = result.problem_created
    ? 'doneCreated'
    : result.problem_id
      ? 'doneJoined'
      : 'doneWaiting';

  return (
    <section
      role="status"
      className="rounded-card border border-emerald-200 bg-emerald-50 p-5 sm:p-6"
    >
      <p className="flex items-center gap-2 text-[20px] font-semibold text-emerald-800">
        <CheckCircle2 size={22} aria-hidden="true" />
        {text('doneTitle')}
      </p>
      {district && (
        <p className="mt-2 text-[14px] text-city-text">
          {text('doneDistrict', { district: localized(district, 'name') })}
        </p>
      )}
      <p className="mt-1 text-[14px] leading-6 text-city-text">{text(outcome)}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onTrack}
          className="min-h-12 rounded-lg bg-gov-600 px-5 text-[14px] font-semibold text-white hover:bg-gov-700"
        >
          {text('doneTrack')}
        </button>
        <button
          type="button"
          onClick={onAnother}
          className="min-h-12 rounded-lg border border-gov-600 bg-white px-5 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
        >
          {text('doneAnother')}
        </button>
      </div>
    </section>
  );
}

/** The old CityEye appeal form, for the region's topics and rules. */
export default function PublicReport({ direction, overview, onSent, onTrack }) {
  const { lang, localized } = useI18n();
  const text = (key, params) => publicText(lang, key, params);
  const [topicId, setTopicId] = useState('');
  const [point, setPoint] = useState(null);
  const [address, setAddress] = useState('');
  const [body, setBody] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [mapKey, setMapKey] = useState(0);

  const topics = overview.topics.filter((topic) => topic.is_active);
  const formView = useMemo(() => pickFormView(direction, overview.cells), [direction, overview]);
  const hasPlace = Boolean(point) || address.trim().length > 0;
  const missing = !topicId ? 'needTopic' : !hasPlace ? 'needPlace' : null;

  // Stable, or the map would start over on every keystroke.
  const pickPlace = useCallback(({ lat, lng, address: found }) => {
    setPoint({ lat, lng });
    if (found) setAddress(found);
  }, []);

  function reset() {
    setTopicId('');
    setPoint(null);
    setAddress('');
    setBody('');
    setError(null);
    setResult(null);
    setMapKey((key) => key + 1);
    window.scrollTo(0, 0);
  }

  async function submit(event) {
    event.preventDefault();
    if (missing) return;
    setBusy(true);
    setError(null);
    try {
      const response = await submitResidentAppeal(
        direction.slug,
        { topic_id: topicId, lat: point?.lat, lng: point?.lng, address, body },
        website,
      );
      if (response.appeal_id) rememberMyAppeal(direction.slug, response.appeal_id);
      setResult(response);
      window.scrollTo(0, 0);
      onSent();
    } catch (submitError) {
      const message = submitError?.message ?? '';
      if (message.includes('Rate limit')) setError(text('tooMany'));
      else setError(lang === 'ru' && message ? message : text('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-3 pb-24 pt-6 sm:px-5 sm:pt-10">
      <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-city-text">
        {text('reportTitle')}
      </h1>
      <p className="mt-1 text-[14px] leading-6 text-city-muted">{text('reportLead')}</p>

      {result ? (
        <div className="mt-5">
          <SentCard
            result={result}
            overview={overview}
            onTrack={() => {
              reset();
              onTrack();
            }}
            onAnother={reset}
          />
        </div>
      ) : (
        <form onSubmit={submit} className="mt-5 flex flex-col gap-3">
          <Section title={text('stepTopic')} required>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {topics.map((topic) => {
                const look = topicLook(topic);
                const Icon = look.icon;
                const active = topicId === topic.id;
                return (
                  <button
                    key={topic.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTopicId(topic.id)}
                    className={`flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-card border px-2 py-3 text-center text-[13px] transition ${
                      active
                        ? 'border-gov-600 bg-gov-50 font-semibold text-gov-700 ring-1 ring-gov-600'
                        : 'border-city-border bg-white text-city-text hover:border-city-border-hover'
                    }`}
                  >
                    <Icon size={22} aria-hidden="true" style={{ color: look.color }} />
                    {localized(topic, 'name')}
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title={text('stepPlace')} required>
            <label className="mt-3 block text-[13px] font-medium text-city-text">
              {text('address')}
              <span className="relative mt-1 block">
                <MapPin
                  size={16}
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-city-muted"
                />
                <input
                  value={address}
                  maxLength={300}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder={text('addressExample')}
                  className="min-h-12 w-full rounded-lg border border-city-border bg-white pl-9 pr-3 text-[14px] text-city-text"
                />
              </span>
            </label>
            <p className="mt-3 text-[13px] text-city-muted">{text('stepPlaceHint')}</p>
            <div className="relative mt-2 h-[300px] overflow-hidden rounded-card border border-city-border">
              <YandexMap
                key={mapKey}
                interactive
                onLocationSelect={pickPlace}
                center={formView.center}
                zoom={formView.zoom}
              />
            </div>
          </Section>

          <Section title={text('stepText')}>
            <div className="mt-2 flex justify-end">
              <VoiceInput
                onTranscript={(spoken) =>
                  setBody((previous) => (previous ? `${previous} ${spoken}` : spoken))
                }
              />
            </div>
            <textarea
              rows={4}
              value={body}
              maxLength={MAX_TEXT}
              onChange={(event) => setBody(event.target.value)}
              placeholder={text('textPlaceholder')}
              aria-label={text('stepText')}
              className="mt-2 w-full rounded-lg border border-city-border p-3 text-[14px] text-city-text"
            />
            <p className="mt-1 text-[12px] text-city-muted">{text('textHint')}</p>
          </Section>

          {/* People don't see this field; bots that fill every field do. */}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
            className="absolute -left-[9999px] h-px w-px opacity-0"
          />

          <div
            className={`rounded-card border px-4 py-3 text-[13px] ${
              missing
                ? 'border-city-border bg-city-surface2 text-city-muted'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {text(missing ?? 'ready')}
          </div>

          {error && (
            <p role="alert" className="text-[13px] text-rose-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || Boolean(missing)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-gov-600 px-5 text-[15px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
          >
            <Send size={17} aria-hidden="true" />
            {busy ? text('sending') : text('send')}
          </button>
        </form>
      )}
    </div>
  );
}
