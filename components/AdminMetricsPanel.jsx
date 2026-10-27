import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { getAdminMetrics } from '../lib/client/api';

const WINDOWS = [
  { key: '1h', label: '1 час' },
  { key: '6h', label: '6 часов' },
  { key: '24h', label: 'Сутки' },
  { key: '7d', label: 'Неделя' },
];

const CARD_STYLE = {
  background: '#fff',
  border: '1px solid #e8eaed',
  borderRadius: 16,
  padding: '18px 20px',
};

const SECTION_TITLE = { fontSize: 15, fontWeight: 700, color: '#0f172a' };
const SECTION_SUB = { fontSize: 12, color: '#94a3b8', marginTop: 3 };
const META_LABEL = {
  fontSize: 11,
  fontWeight: 600,
  color: '#64748b',
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

function fmtPct(v) {
  if (v == null) return '—';
  return `${(v * 100).toFixed(1)}%`;
}
function fmtMs(v) {
  if (v == null) return '—';
  if (v >= 1000) return `${(v / 1000).toFixed(2)} с`;
  return `${v} мс`;
}
function fmtNum(v) {
  if (v == null) return '—';
  return Number(v).toLocaleString('ru-RU');
}

function pickTone(kind, value) {
  if (value == null) return { color: '#0f172a', bg: 'transparent' };
  if (kind === 'error') {
    if (value >= 0.05) return { color: '#dc2626', bg: '#fef2f2', border: '#fecaca' };
    if (value >= 0.01) return { color: '#c2410c', bg: '#fff7ed', border: '#fed7aa' };
    return { color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' };
  }
  if (kind === 'success') {
    return { color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' };
  }
  if (kind === 'fallback' || kind === 'deadline') {
    if (value >= 0.1) return { color: '#c2410c', bg: '#fff7ed', border: '#fed7aa' };
    return { color: '#0f172a', bg: '#f8fafc', border: '#e2e8f0' };
  }
  return { color: '#0f172a', bg: '#f8fafc', border: '#e2e8f0' };
}

function Stat({ label, value, hint, tone }) {
  const t = tone || { color: '#0f172a', bg: '#f8fafc', border: '#e2e8f0' };
  return (
    <div
      style={{
        flex: '1 1 140px',
        minWidth: 140,
        background: t.bg || '#f8fafc',
        border: `1px solid ${t.border || '#e2e8f0'}`,
        borderRadius: 12,
        padding: '12px 14px',
      }}
    >
      <div style={META_LABEL}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: t.color, marginTop: 4, lineHeight: 1.1 }}>
        {value}
      </div>
      {hint && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

function Bar({ name, count, max, color = '#6366f1' }) {
  const pct = max > 0 ? (count / max) * 100 : 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
      <div
        style={{
          fontSize: 12,
          color: '#475569',
          minWidth: 110,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {name}
      </div>
      <div
        style={{ flex: 1, height: 8, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: '100%',
            background: color,
            borderRadius: 4,
            transition: 'width 0.3s ease',
          }}
        />
      </div>
      <div
        style={{
          fontSize: 12,
          color: '#0f172a',
          fontWeight: 600,
          minWidth: 40,
          textAlign: 'right',
        }}
      >
        {fmtNum(count)}
      </div>
    </div>
  );
}

function BucketCard({ title, hint, buckets, color = '#6366f1' }) {
  const entries = Object.entries(buckets || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const max = entries.length > 0 ? entries[0][1] : 0;
  return (
    <div style={CARD_STYLE}>
      <div style={{ marginBottom: 14 }}>
        <div style={SECTION_TITLE}>{title}</div>
        {hint && <div style={SECTION_SUB}>{hint}</div>}
      </div>
      {entries.length === 0 ? (
        <div
          style={{
            borderRadius: 12,
            border: '1px dashed #d1d5db',
            background: '#f8fafc',
            padding: '14px 16px',
            fontSize: 12,
            color: '#64748b',
          }}
        >
          Нет данных за выбранный период
        </div>
      ) : (
        <div>
          {entries.map(([name, n]) => (
            <Bar key={name} name={name} count={n} max={max} color={color} />
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminMetricsPanel({ user }) {
  const [windowKey, setWindowKey] = useState('24h');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const isDemoUser = Boolean(user?.demo);
  const canViewMetrics = !isDemoUser && user?.role === 'government' && user?.status === 'active';

  const load = useCallback(
    async (w) => {
      if (!canViewMetrics) return;
      setLoading(true);
      setError(null);
      try {
        const res = await getAdminMetrics({ window: w });
        setData(res);
      } catch (err) {
        setError(err.message || 'Не удалось загрузить метрики');
      } finally {
        setLoading(false);
      }
    },
    [canViewMetrics],
  );

  useEffect(() => {
    if (!canViewMetrics) {
      setData(null);
      setError(null);
      return;
    }
    load(windowKey);
  }, [canViewMetrics, load, windowKey]);

  const summary = data?.summary;
  const breakers = data?.breakers || {};
  const breakerEntries = Object.entries(breakers);
  const openBreakers = breakerEntries.filter(([, b]) => b.open);
  const sinceDate = data?.since ? new Date(data.since) : null;

  return (
    <section style={{ marginBottom: 20 }}>
      {/* Section header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 12,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#0f172a', letterSpacing: -0.2 }}>
            Мониторинг AI-конвейера
          </div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
            Производительность, стоимость и доступность системы триажа
            {sinceDate && (
              <span style={{ color: '#94a3b8', marginLeft: 8 }}>
                · с{' '}
                {sinceDate.toLocaleString('ru-RU', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>
          {data?.warning && (
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: '#c2410c',
                background: '#fff7ed',
                border: '1px solid #fed7aa',
                borderRadius: 8,
                padding: '6px 10px',
                display: 'inline-block',
              }}
            >
              {data.warning}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              background: '#fff',
              border: '1px solid #e8eaed',
              borderRadius: 10,
              padding: 3,
            }}
          >
            {WINDOWS.map((w) => (
              <button
                key={w.key}
                type="button"
                onClick={() => setWindowKey(w.key)}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 7,
                  border: 'none',
                  cursor: 'pointer',
                  background: w.key === windowKey ? '#6366f1' : 'transparent',
                  color: w.key === windowKey ? '#fff' : '#475569',
                  transition: 'background 0.2s',
                }}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => load(windowKey)}
            disabled={loading}
            title="Обновить"
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              border: '1px solid #e8eaed',
              background: '#fff',
              color: '#475569',
              cursor: loading ? 'wait' : 'pointer',
              fontSize: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {loading ? '⋯' : '↻'}
          </button>
        </div>
      </div>

      {isDemoUser && (
        <div
          style={{ ...CARD_STYLE, borderColor: '#fed7aa', background: '#fff7ed', marginBottom: 14 }}
        >
          <div style={{ fontSize: 13, color: '#c2410c', fontWeight: 600 }}>
            Метрики доступны только с настоящей авторизацией
          </div>
          <div style={{ fontSize: 12, color: '#9a3412', marginTop: 4 }}>
            Войдите через аккаунт акимата. Demo-вход не имеет доступа к серверным данным.
          </div>
        </div>
      )}

      {!isDemoUser && !canViewMetrics && (
        <div
          style={{ ...CARD_STYLE, borderColor: '#dbeafe', background: '#eff6ff', marginBottom: 14 }}
        >
          <div style={{ fontSize: 13, color: '#1d4ed8', fontWeight: 600 }}>
            Мониторинг доступен сотрудникам акимата
          </div>
          <div style={{ fontSize: 12, color: '#1e40af', marginTop: 4 }}>
            Войдите в активный аккаунт акимата, чтобы открыть метрики AI-конвейера.
          </div>
          <Link
            href="/auth/gov"
            className="glass-button-primary"
            style={{ marginTop: 12, padding: '8px 12px', fontSize: 12, textDecoration: 'none' }}
          >
            Войти в кабинет акимата
          </Link>
        </div>
      )}

      {canViewMetrics && error && (
        <div
          style={{ ...CARD_STYLE, borderColor: '#fecaca', background: '#fef2f2', marginBottom: 14 }}
        >
          <div style={{ fontSize: 13, color: '#dc2626', fontWeight: 600 }}>Ошибка загрузки</div>
          <div style={{ fontSize: 12, color: '#7f1d1d', marginTop: 4 }}>{error}</div>
        </div>
      )}

      {canViewMetrics && summary && (
        <>
          {/* KPI strip — single white container, like StatCards row */}
          <div style={{ ...CARD_STYLE, marginBottom: 14 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <Stat label="Запусков" value={fmtNum(summary.total_runs)} hint="за период" />
              <Stat
                label="Успех"
                value={fmtPct(summary.success_rate)}
                tone={pickTone('success', summary.success_rate)}
              />
              <Stat
                label="Ошибки"
                value={fmtPct(summary.error_rate)}
                tone={pickTone('error', summary.error_rate)}
              />
              <Stat
                label="Fallback"
                value={fmtPct(summary.fallback_rate)}
                hint="резервный провайдер"
                tone={pickTone('fallback', summary.fallback_rate)}
              />
              <Stat
                label="Превышен дедлайн"
                value={fmtPct(summary.deadline_exceeded_rate)}
                tone={pickTone('deadline', summary.deadline_exceeded_rate)}
              />
            </div>
          </div>

          {/* Latency + tokens */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: 14,
              marginBottom: 14,
            }}
          >
            <div style={CARD_STYLE}>
              <div style={{ marginBottom: 14 }}>
                <div style={SECTION_TITLE}>Латентность</div>
                <div style={SECTION_SUB}>Время полного прохода конвейера</div>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <Stat label="P50 (медиана)" value={fmtMs(summary.latency_ms?.p50)} />
                <Stat label="P95" value={fmtMs(summary.latency_ms?.p95)} />
                <Stat label="P99" value={fmtMs(summary.latency_ms?.p99)} />
              </div>
            </div>

            <div style={CARD_STYLE}>
              <div style={{ marginBottom: 14 }}>
                <div style={SECTION_TITLE}>Расход токенов</div>
                <div style={SECTION_SUB}>Прокси-метрика стоимости вызовов LLM</div>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <Stat label="Всего" value={fmtNum(summary.tokens?.total)} />
                <Stat
                  label="Среднее"
                  value={fmtNum(summary.tokens?.avg_per_run)}
                  hint="на запуск"
                />
                <Stat
                  label="Промт / Ответ"
                  value={`${fmtNum(summary.tokens?.prompt)} / ${fmtNum(summary.tokens?.completion)}`}
                />
              </div>
            </div>
          </div>

          {/* Distributions */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: 14,
              marginBottom: 14,
            }}
          >
            <BucketCard
              title="По классификатору"
              hint="Источник решения о типе"
              buckets={summary.by_classifier}
              color="#6366f1"
            />
            <BucketCard
              title="По маршруту"
              hint="Куда направлен кейс"
              buckets={summary.by_route}
              color="#22c55e"
            />
            <BucketCard
              title="По важности"
              hint="Распределение severity"
              buckets={summary.by_severity}
              color="#f59e0b"
            />
          </div>

          {summary.by_error_kind && Object.keys(summary.by_error_kind).length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <BucketCard
                title="Структура ошибок"
                hint="Классификация по типу сбоя upstream"
                buckets={summary.by_error_kind}
                color="#ef4444"
              />
            </div>
          )}

          {/* Breakers */}
          <div style={CARD_STYLE}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <div>
                <div style={SECTION_TITLE}>Состояние upstream-сервисов</div>
                <div style={SECTION_SUB}>Circuit breakers для AI/embedding/OCR</div>
              </div>
              {openBreakers.length > 0 && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 12px',
                    borderRadius: 999,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#dc2626',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  ⚠ {openBreakers.length} открыто
                </span>
              )}
            </div>

            {breakerEntries.length === 0 ? (
              <div
                style={{
                  borderRadius: 12,
                  border: '1px dashed #d1d5db',
                  background: '#f8fafc',
                  padding: '14px 16px',
                  fontSize: 12,
                  color: '#64748b',
                }}
              >
                Все сервисы работают штатно
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {breakerEntries.map(([name, b]) => {
                  const open = b.open;
                  return (
                    <span
                      key={name}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '6px 12px',
                        borderRadius: 8,
                        background: open ? '#fef2f2' : '#f0fdf4',
                        border: `1px solid ${open ? '#fecaca' : '#bbf7d0'}`,
                        color: open ? '#dc2626' : '#15803d',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          background: open ? '#dc2626' : '#22c55e',
                        }}
                      />
                      <span>{name}</span>
                      <span style={{ color: open ? '#7f1d1d' : '#166534', fontWeight: 500 }}>
                        {open
                          ? `· пауза ${Math.ceil(b.cooldown_ms_remaining / 1000)} с`
                          : `· сбоев ${b.failures}`}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
