'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { IS_PUBLIC_SITE } from '../../lib/site';
import { useCurrentPlace, useTerritory } from '../../lib/client/territory';
import { DOT_STAGES, dotStage } from '../../lib/client/yandexMapVisuals';
import { FEED_FILTERS, feedItems, supportable } from '../../lib/client/feed';
import SupportButton from '../app/SupportButton';

/**
 * The feed: the chosen place's problems, newest first, with only what the
 * data says — stage, service, deadline, residents' appeals, supports, the
 * photo «после». The same records as the map for the same place.
 */

function formatDate(value) {
  const time = Date.parse(value ?? '');
  if (!Number.isFinite(time)) return null;
  return new Date(time).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function Stage({ report }) {
  const stage = DOT_STAGES.find((item) => item.id === dotStage(report)) ?? DOT_STAGES[0];
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[13px] font-medium"
      style={{ color: stage.color }}
    >
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 rounded-full"
        style={{ background: stage.color }}
      />
      {stage.one ?? stage.label}
    </span>
  );
}

function FeedCard({ report, onOpenMap }) {
  const resolved = report.status === 'resolved';
  const voice = report.source === 'district_voice';
  const created = formatDate(report.created_at);
  const due = resolved ? null : formatDate(report.due_at);
  const facts = [
    report.assigned_org_name ? `Служба: ${report.assigned_org_name}` : null,
    due ? `Срок: ${due}` : null,
    voice && Number.isFinite(report.appeal_count)
      ? `Обращений жителей: ${report.appeal_count}`
      : null,
  ].filter(Boolean);
  const after = resolved ? report.completion_image_url : null;

  return (
    <article
      data-feed-item={report.id}
      className="border-b border-city-border px-4 py-4 last:border-b-0 sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stage report={report} />
        {created ? <span className="text-[13px] text-city-muted">{created}</span> : null}
        {report.is_demo ? (
          <span className="rounded-[6px] border border-dashed border-city-border px-2 py-0.5 text-[12px] text-city-muted">
            Пример
          </span>
        ) : null}
      </div>
      <h2 className="mt-1.5 text-[17px] font-semibold leading-snug text-city-text">
        {report.detected_issue_title || report.title || 'Проблема'}
      </h2>
      {report.address ? (
        <div className="mt-0.5 text-[14px] text-city-muted">{report.address}</div>
      ) : null}
      {/* A waste task says its own state and residents' messages in one line. */}
      {!voice && report.description ? (
        <p className="mt-2 text-[14px] text-city-text">{report.description}</p>
      ) : null}
      {facts.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-city-text">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </div>
      ) : null}
      {after ? (
        <figure className="mt-3 max-w-[420px] overflow-hidden rounded-[10px] border border-city-border">
          <img src={after} alt="Фото после" className="h-48 w-full object-cover" loading="lazy" />
          <figcaption className="px-3 py-1.5 text-[12px] text-city-muted">После</figcaption>
        </figure>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        {supportable(report) ? (
          <SupportButton
            problemId={report.problem_id}
            count={report.support_count ?? 0}
            closed={resolved}
          />
        ) : null}
        <button
          type="button"
          onClick={() => onOpenMap(report)}
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2 text-[13px] font-medium text-gov-600 hover:bg-gov-50"
        >
          <MapPin size={14} aria-hidden="true" />
          На карте
        </button>
      </div>
    </article>
  );
}

export default function FeedTab({ reports = [], loading = false, onOpenReportOnMap }) {
  const { territory } = useTerritory();
  const { place } = useCurrentPlace();
  const [filter, setFilter] = useState('all');
  // Residents: the chosen place, as on the map. Staff: everything they load.
  const scope = IS_PUBLIC_SITE ? place : null;
  const all = useMemo(() => feedItems(reports, scope), [reports, scope]);
  const items = useMemo(() => feedItems(reports, scope, filter), [reports, scope, filter]);
  const where = IS_PUBLIC_SITE && territory ? (place?.name ?? territory.region) : null;

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col pb-10">
      <section className="rounded-[16px] border border-city-border bg-white px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold text-city-text">
              {where ? `Лента · ${where}` : 'Лента'}
            </h1>
            <div className="mt-0.5 text-[13px] text-city-muted">
              {loading && all.length === 0 ? 'Загрузка…' : `Найдено: ${items.length}`}
            </div>
          </div>
          {/* Residents have «Сообщить» in the bar above. */}
          {IS_PUBLIC_SITE ? null : (
            <Link
              href="/report"
              className="inline-flex h-10 items-center rounded-[10px] bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700"
            >
              Сообщить
            </Link>
          )}
        </div>
        {/* One row; on a phone it scrolls sideways instead of wrapping. */}
        <div
          role="group"
          aria-label="Отбор"
          className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 sm:gap-2 [scrollbar-width:none] sm:mx-0 sm:px-0"
        >
          {FEED_FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.id)}
                className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[10px] border px-2.5 text-[13px] sm:px-3 font-medium ${
                  active
                    ? 'border-gov-600 bg-gov-600 text-white'
                    : 'border-city-border bg-white text-city-text hover:border-gov-600'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4 overflow-hidden rounded-[16px] border border-city-border bg-white">
        {items.length > 0 ? (
          items.map((report) => (
            <FeedCard key={report.id} report={report} onOpenMap={onOpenReportOnMap} />
          ))
        ) : loading ? (
          <p className="px-5 py-10 text-center text-[14px] text-city-muted">Загрузка…</p>
        ) : all.length > 0 ? (
          <p className="px-5 py-10 text-center text-[14px] text-city-muted">Нет таких обращений</p>
        ) : (
          <div className="flex flex-col items-center px-5 py-12 text-center">
            <p className="text-[16px] text-city-text">Здесь пока нет обращений</p>
            <Link
              href="/report"
              className="mt-4 inline-flex h-10 items-center rounded-[10px] bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700"
            >
              Сообщить
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
