import { useEffect, useRef, useState } from 'react';
import {
  analyzeImage,
  analyzeImageStream,
  createReport,
  submitPublicReport,
} from '../../lib/client/api';
import { IS_PUBLIC_SITE } from '../../lib/site';
import { useCurrentPlace, useTerritory } from '../../lib/client/territory';
import { AI_PIPELINE_ENABLED } from '../../lib/client/flags';
import { uploadPhoto } from '../../lib/client/photoUpload';
import { AITriagePanel } from '../AITriagePanel';
import { getAIDossier } from '../../lib/client/aiTriage';
import { buildCollaborationFields } from '../../lib/client/reportCollaboration';
import { VoiceInput } from '../VoiceInput';
import { useOfflineReportQueue } from '../../lib/client/useOfflineReportQueue';
import { rememberTicket } from '../../lib/client/myTickets';
import { residentBotLink, ticketDeepLink } from '../../lib/telegram/deepLink';
import { waitForYmaps } from '../../lib/client/yandexMapLoader';

const MIN_CONTEXT_COMMENT = 8;
const MAX_ANALYZE_IMAGE_BYTES = 1_500_000;

const TYPES = [
  {
    id: 'road',
    label: 'Яма / Дорога',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
  {
    id: 'lighting',
    label: 'Освещение',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="12" cy="12" r="5" />
        <line x1="12" y1="1" x2="12" y2="3" />
        <line x1="12" y1="21" x2="12" y2="23" />
        <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
        <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
        <line x1="1" y1="12" x2="3" y2="12" />
        <line x1="21" y1="12" x2="23" y2="12" />
      </svg>
    ),
  },
  {
    id: 'waste',
    label: 'Мусор',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <polyline points="3 6 5 6 21 6" />
        <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2" />
      </svg>
    ),
  },
  {
    id: 'vandal',
    label: 'Вандализм',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4z" />
      </svg>
    ),
  },
  {
    id: 'parking',
    label: 'Парковка',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M9 17V7h4a3 3 0 010 6H9" />
      </svg>
    ),
  },
  {
    id: 'other',
    label: 'Другое',
    icon: (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
    ),
  },
];

const PIN_SVG = encodeURIComponent(`
  <svg width="28" height="36" viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg">
    <path d="M14 1C7.37 1 2 6.37 2 13c0 9.75 12 21 12 21S26 22.75 26 13C26 6.37 20.63 1 14 1z"
      fill="#0b4ea2" filter="drop-shadow(0 2px 4px rgba(0,0,0,.3))"/>
    <circle cx="14" cy="13" r="5" fill="white"/>
  </svg>
`);

function PipelineIcon({ name, size = 14, color = 'currentColor' }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: '2',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  };
  const paths = {
    camera: (
      <>
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
        <circle cx="12" cy="13" r="4" />
      </>
    ),
    brain: (
      <>
        <path d="M12 2a4 4 0 0 0-4 4v1a4 4 0 0 0-4 4 4 4 0 0 0 3 3.87V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-5.13A4 4 0 0 0 20 11a4 4 0 0 0-4-4V6a4 4 0 0 0-4-4z" />
      </>
    ),
    link: (
      <>
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </>
    ),
    route: (
      <>
        <circle cx="6" cy="19" r="3" />
        <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7H6a3.5 3.5 0 0 1 0-7h12" />
        <circle cx="18" cy="5" r="3" />
      </>
    ),
    target: (
      <>
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" />
      </>
    ),
    lightbulb: (
      <>
        <path d="M9 18h6" />
        <path d="M10 22h4" />
        <path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />
      </>
    ),
  };
  return <svg {...props}>{paths[name]}</svg>;
}

const PIPELINE_STEP_META = {
  input_ocr: { icon: 'camera', label: 'OCR анализ фото', sub: 'Извлекаем визуальный контекст' },
  classify: { icon: 'brain', label: 'Классификация', sub: 'Определяем тип и срочность' },
  embed: { icon: 'link', label: 'Векторизация', sub: 'Собираем семантический вектор кейса' },
  dedup: { icon: 'search', label: 'Dedup', sub: 'Ищем похожие кейсы и соседние точки' },
  route: { icon: 'route', label: 'Маршрутизация', sub: 'Определяем owner и контур исполнения' },
  score: { icon: 'target', label: 'Скоринг', sub: 'Считаем приоритет и давление на поток' },
  explain: { icon: 'lightbulb', label: 'Explainability', sub: 'Собираем обоснование' },
};

const PIPELINE_ORDER = ['input_ocr', 'classify', 'embed', 'dedup', 'route', 'score', 'explain'];

function createInitialPipelineState() {
  return PIPELINE_ORDER.map((step) => ({
    step,
    state: 'pending',
    latency_ms: null,
    result: '',
    meta: {},
    error: '',
  }));
}

function mergePipelineState(current, incoming) {
  const next = current.map((step) => ({ ...step }));
  const targetIndex = next.findIndex((step) => step.step === incoming.step);
  if (targetIndex === -1) return current;

  next[targetIndex] = {
    ...next[targetIndex],
    ...incoming,
  };
  return next;
}

function PipelineStepCard({ step, compact = false }) {
  const meta = PIPELINE_STEP_META[step.step];
  if (!meta) return null;

  const isRunning = step.state === 'step_started';
  const isDone = step.state === 'step_completed';
  const isFailed = step.state === 'step_failed';
  const palette = isFailed
    ? { bg: '#fff1f2', border: '#fecdd3', title: '#be123c', sub: '#9f1239', badge: '#ffe4e6' }
    : isDone
      ? { bg: '#f0fdf4', border: '#bbf7d0', title: '#15803d', sub: '#166534', badge: '#dcfce7' }
      : isRunning
        ? { bg: '#eef4fc', border: '#b9d3f2', title: '#0a4188', sub: '#0a4188', badge: '#dce9f9' }
        : { bg: '#f8f9fb', border: '#e5e8ef', title: '#0f172a', sub: '#94a3b8', badge: '#f1f5f9' };

  return (
    <div
      style={{
        borderRadius: 14,
        border: `1px solid ${palette.border}`,
        background: palette.bg,
        padding: compact ? '10px 12px' : '12px 14px',
        minHeight: compact ? 84 : 96,
        transition: 'all 0.24s ease',
        boxShadow: 'none',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {isRunning && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(120deg, rgba(11,78,162,0.04) 0%, rgba(11,78,162,0.12) 48%, rgba(11,78,162,0.04) 100%)',
            animation: 'traceSweep 1.9s linear infinite',
            transform: 'translateX(-100%)',
          }}
        />
      )}

      <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            background: palette.badge,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 16,
            flexShrink: 0,
          }}
        >
          {isDone ? (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#15803d"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          ) : (
            <PipelineIcon name={meta.icon} size={14} color={palette.title} />
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: palette.title }}>{meta.label}</div>
          <div style={{ marginTop: 4, fontSize: 11, color: palette.sub, lineHeight: 1.45 }}>
            {isFailed ? step.error || 'Шаг завершился с ошибкой' : step.result || meta.sub}
          </div>
        </div>
        {isRunning ? (
          <div
            style={{
              width: 14,
              height: 14,
              border: '2px solid #0b4ea2',
              borderTopColor: 'transparent',
              borderRadius: '50%',
              animation: 'spin 0.8s linear infinite',
              marginTop: 4,
            }}
          />
        ) : null}
      </div>

      {(step.latency_ms != null || step.meta?.branch === 'parallel') && (
        <div
          style={{ position: 'relative', marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}
        >
          {step.meta?.branch === 'parallel' && (
            <span style={pipelineMetaBadgeStyle}>Parallel branch</span>
          )}
          {step.latency_ms != null && (
            <span style={pipelineMetaBadgeStyle}>{step.latency_ms}ms</span>
          )}
        </div>
      )}
    </div>
  );
}

function LivePipelineTrace({ steps, loading, totalLatency, streamMode, fallbackNotice }) {
  if (!loading && !steps.some((step) => step.state !== 'pending')) return null;

  const verticalSteps = steps.filter((step) => !['classify', 'embed'].includes(step.step));
  const classifyStep = steps.find((step) => step.step === 'classify');
  const embedStep = steps.find((step) => step.step === 'embed');

  return (
    <div
      style={{
        borderRadius: 14,
        background: 'linear-gradient(145deg, rgba(255,255,255,0.96), rgba(239,244,255,0.94))',
        border: '1px solid #dbe4ff',
        padding: 18,
        marginBottom: 16,
        boxShadow: 'none',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 14,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div
            style={{
              fontSize: 11,
              fontWeight: 800,
              color: '#0b4ea2',
              marginBottom: 4,
            }}
          >
            Ход обработки
          </div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
            {loading ? 'Пайплайн выполняется в реальном времени' : 'Пайплайн завершён'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span style={pipelineMetaBadgeStyle}>
            {streamMode === 'live' ? 'Live SSE' : 'Standard analyze'}
          </span>
          {totalLatency != null ? (
            <span style={pipelineMetaBadgeStyle}>Total {totalLatency}ms</span>
          ) : null}
        </div>
      </div>

      {fallbackNotice ? (
        <div
          style={{
            marginBottom: 12,
            borderRadius: 14,
            border: '1px solid #fde68a',
            background: '#fffbeb',
            color: '#92400e',
            padding: '10px 12px',
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          {fallbackNotice}
        </div>
      ) : null}

      <div style={{ display: 'grid', gap: 10 }}>
        {verticalSteps.slice(0, 1).map((step) => (
          <PipelineStepCard key={step.step} step={step} />
        ))}

        <div
          className="report-pipeline-pair"
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}
        >
          <PipelineStepCard step={classifyStep} compact />
          <PipelineStepCard step={embedStep} compact />
        </div>

        {verticalSteps.slice(1).map((step) => (
          <PipelineStepCard key={step.step} step={step} />
        ))}
      </div>
    </div>
  );
}

const pipelineMetaBadgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  borderRadius: 999,
  padding: '4px 9px',
  fontSize: 10,
  fontWeight: 700,
  color: '#475569',
  border: '1px solid #dbe4f1',
  background: 'rgba(255,255,255,0.74)',
};

function buildContextSignature({
  photoFile,
  selectedType,
  address,
  comment,
  reporterRole,
  photoReady,
  lat,
  lng,
}) {
  if (!photoFile) return '';

  return JSON.stringify({
    photo: `${photoFile.name}:${photoFile.size}:${photoFile.lastModified}`,
    photoReady: Boolean(photoReady),
    selectedType,
    address: address.trim(),
    comment: comment.trim(),
    reporterRole,
    lat: lat ?? null,
    lng: lng ?? null,
  });
}

function buildPhotoToken(file) {
  if (!file) return '';
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function shouldFallbackToStandardAnalyze(error) {
  const message = String(error?.message || '');
  return [
    'STREAM_UNAVAILABLE',
    'STREAM_STALLED',
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    'Streaming completed without final result',
  ].includes(message);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (loadEvent) => resolve(loadEvent.target?.result || null);
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение.'));
    reader.readAsDataURL(file);
  });
}

async function buildAnalyzePreview(file) {
  const rawDataUrl = await readFileAsDataUrl(file);
  if (!rawDataUrl || typeof window === 'undefined') return rawDataUrl;

  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось подготовить изображение.'));
    img.src = rawDataUrl;
  }).catch(() => null);

  if (!image) return rawDataUrl;

  const maxSide = 1600;
  const largestSide = Math.max(image.width, image.height);
  const needsResize = largestSide > maxSide;
  const needsCompression = file.size > MAX_ANALYZE_IMAGE_BYTES;
  if (!largestSide || (!needsResize && !needsCompression)) return rawDataUrl;

  const scale = needsResize ? maxSide / largestSide : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl;

  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', needsCompression ? 0.8 : 0.86);
}

export default function ReportTab({ onNewReport, user, onRequireAuth }) {
  const { slug: territorySlug, territory } = useTerritory();
  // «Написать в Telegram»: residents' site only, hidden without a bot name.
  const botLink = IS_PUBLIC_SITE
    ? residentBotLink(territorySlug, process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME)
    : null;
  const { place } = useCurrentPlace();
  // Where the form map opens: the chosen place, else the territory.
  const view = place
    ? { lat: place.lat, lng: place.lng, zoom: place.zoom }
    : territory
      ? { lat: territory.map_lat, lng: territory.map_lng, zoom: territory.map_zoom }
      : null;
  const [selectedType, setSelectedType] = useState('');
  const [address, setAddress] = useState('');
  const [comment, setComment] = useState('');
  // Residents agree to the processing of personal data before sending (Law of RK).
  const [consent, setConsent] = useState(false);
  const [location, setLocation] = useState(null);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [copied, setCopied] = useState(false);
  const [analyzedSignature, setAnalyzedSignature] = useState('');
  const [pipelineSteps, setPipelineSteps] = useState(() => createInitialPipelineState());
  const [pipelineLatency, setPipelineLatency] = useState(null);
  const [traceMode, setTraceMode] = useState('idle');
  const [traceFallbackNotice, setTraceFallbackNotice] = useState('');

  const fileInputRef = useRef(null);
  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  // The territory may arrive after the map is made: read it when making the map,
  // and move the map when it changes.
  const viewRef = useRef(view);
  const viewKey = view ? `${view.lat}:${view.lng}:${view.zoom}` : '';
  useEffect(() => {
    viewRef.current = view;
    if (mapInstance.current && view) {
      mapInstance.current.setCenter([view.lat, view.lng], view.zoom ?? 13);
    }
    // The key stands for the view's numbers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);
  const placemarkRef = useRef(null);
  const pendingAnalyzeSignature = useRef('');
  const analyzeAbortRef = useRef(null);
  const previewTokenRef = useRef('');

  const offlineQueue = useOfflineReportQueue();

  const reporterRole = user?.role || 'citizen';
  const isBusinessAuthor = reporterRole === 'business';
  const hasPhoto = Boolean(photoFile);
  const hasAnalyzablePhoto = Boolean(photoFile && photoPreview);
  const isPreparingPhoto = hasPhoto && !photoPreview;
  const hasContext = Boolean(
    selectedType || address.trim() || comment.trim().length >= MIN_CONTEXT_COMMENT,
  );
  const contextSignature = buildContextSignature({
    photoFile,
    selectedType,
    address,
    comment,
    reporterRole,
    photoReady: hasAnalyzablePhoto,
    lat: location?.lat,
    lng: location?.lng,
  });
  const isResultFresh = Boolean(result) && analyzedSignature === contextSignature;
  const isResultStale =
    Boolean(result) && Boolean(analyzedSignature) && analyzedSignature !== contextSignature;
  const canManualAnalyze = hasAnalyzablePhoto && hasContext && !loading;
  const successDossier = result ? getAIDossier(result) : null;
  const canSubmit =
    (!IS_PUBLIC_SITE || consent) &&
    (AI_PIPELINE_ENABLED
      ? !saving && !loading && isResultFresh
      : !saving && hasPhoto && Boolean(selectedType));

  useEffect(() => {
    let active = true;

    const initMap = () => {
      if (!active || mapInstance.current) return;

      mapInstance.current = new window.ymaps.Map(
        mapRef.current,
        {
          center: viewRef.current
            ? [viewRef.current.lat, viewRef.current.lng]
            : [43.238949, 76.889709],
          zoom: viewRef.current?.zoom ?? 13,
          controls: ['zoomControl'],
        },
        { suppressMapOpenBlock: true },
      );

      mapInstance.current.events.add('click', async (event) => {
        const coords = event.get('coords');

        if (placemarkRef.current) {
          mapInstance.current.geoObjects.remove(placemarkRef.current);
        }

        placemarkRef.current = new window.ymaps.Placemark(
          coords,
          {},
          {
            iconLayout: 'default#image',
            iconImageHref: `data:image/svg+xml,${PIN_SVG}`,
            iconImageSize: [28, 36],
            iconImageOffset: [-14, -36],
          },
        );
        mapInstance.current.geoObjects.add(placemarkRef.current);

        try {
          const geo = await window.ymaps.geocode(coords);
          const addr = geo.geoObjects.get(0).getAddressLine();
          setAddress(addr);
          setLocation({ lat: coords[0], lng: coords[1] });
        } catch {
          setLocation({ lat: coords[0], lng: coords[1] });
        }
      });
    };

    waitForYmaps()
      .then(initMap)
      .catch(() => {});

    return () => {
      active = false;
      if (mapInstance.current) {
        mapInstance.current.destroy();
        mapInstance.current = null;
      }
    };
  }, []);

  useEffect(() => () => analyzeAbortRef.current?.abort?.(), []);

  function resetPipelineTrace() {
    setPipelineSteps(createInitialPipelineState());
    setPipelineLatency(null);
    setTraceMode('idle');
    setTraceFallbackNotice('');
  }

  async function runAnalyze(signature = contextSignature, resetOutput = false) {
    if (!photoFile) {
      setError('Сначала загрузите фото.');
      return;
    }

    if (!photoPreview) {
      setError('Подождите, пока изображение подготовится.');
      return;
    }

    if (!hasContext) {
      setError('Добавьте минимальный контекст: тип, адрес или короткое описание.');
      return;
    }

    analyzeAbortRef.current?.abort?.();
    analyzeAbortRef.current = new AbortController();
    pendingAnalyzeSignature.current = signature;
    setLoading(true);
    setError(null);
    resetPipelineTrace();
    setTraceMode('live');
    setTraceFallbackNotice('');
    if (resetOutput) setResult(null);

    try {
      const payload = {
        problemType: selectedType,
        address: address.trim(),
        comment: comment.trim(),
        reporter_role: reporterRole,
        image_present: true,
        // photoPreview is a data URL (base64), not a public HTTP URL. Keep it
        // on the dedicated field so URL validation doesn't apply its 2 KB cap.
        image_data_url: photoPreview,
        lat: location?.lat ?? null,
        lng: location?.lng ?? null,
      };

      let data;

      try {
        data = await analyzeImageStream(payload, {
          signal: analyzeAbortRef.current.signal,
          onEvent: ({ event, data: eventData }) => {
            if (pendingAnalyzeSignature.current !== signature) return;

            if (event === 'step_started' || event === 'step_completed' || event === 'step_failed') {
              setPipelineSteps((current) => mergePipelineState(current, eventData));
              return;
            }

            if (event === 'pipeline_completed') {
              setPipelineLatency(eventData.latency_ms ?? null);
            }
          },
        });
      } catch (streamError) {
        if (streamError?.name === 'AbortError') {
          return;
        }

        const shouldFallback = shouldFallbackToStandardAnalyze(streamError);

        if (!shouldFallback) {
          throw streamError;
        }

        setTraceMode('fallback');
        setTraceFallbackNotice(
          'Streaming progress недоступен. Переключились на стандартный analyze без live-таймлайна.',
        );
        data = await analyzeImage(payload);
      }

      if (pendingAnalyzeSignature.current !== signature) return;

      setResult(data);
      setAnalyzedSignature(signature);
      setPipelineLatency(data?.pipeline_latency_ms ?? null);
      if (Array.isArray(data?.ai_pipeline_trace) && data.ai_pipeline_trace.length > 0) {
        setPipelineSteps((current) =>
          data.ai_pipeline_trace.reduce(
            (acc, step) => mergePipelineState(acc, { ...step, state: 'step_completed' }),
            current,
          ),
        );
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (pendingAnalyzeSignature.current !== signature) return;
      setError(err.message || 'Не удалось выполнить анализ.');
    } finally {
      if (pendingAnalyzeSignature.current === signature) {
        setLoading(false);
        analyzeAbortRef.current = null;
      }
    }
  }

  useEffect(() => {
    if (!AI_PIPELINE_ENABLED) return;
    if (!hasAnalyzablePhoto || !hasContext || saving || submitted || loading) return;
    if (!contextSignature || analyzedSignature === contextSignature) return;

    const timeout = setTimeout(
      () => {
        runAnalyze(contextSignature, false);
      },
      isResultStale ? 350 : 700,
    );

    return () => clearTimeout(timeout);
  }, [
    hasAnalyzablePhoto,
    hasContext,
    saving,
    submitted,
    loading,
    contextSignature,
    analyzedSignature,
    isResultStale,
  ]);

  function resetAnalyzeState() {
    analyzeAbortRef.current?.abort?.();
    pendingAnalyzeSignature.current = '';
    setResult(null);
    setAnalyzedSignature('');
    resetPipelineTrace();
  }

  function removePhoto() {
    previewTokenRef.current = '';
    setPhotoFile(null);
    setPhotoPreview(null);
    resetAnalyzeState();
    setError(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handlePhotoChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const nextToken = buildPhotoToken(file);
    previewTokenRef.current = nextToken;
    setPhotoFile(file);
    setPhotoPreview(null);
    setSubmitted(false);
    setError(null);
    resetAnalyzeState();

    try {
      const nextPreview = await buildAnalyzePreview(file);
      if (previewTokenRef.current === nextToken) {
        setPhotoPreview(nextPreview);
      }
    } catch (previewError) {
      if (previewTokenRef.current === nextToken) {
        setError(previewError.message || 'Не удалось подготовить фото.');
      }
    }
  }

  async function handleSubmit() {
    // The residents' site: no account; the report goes straight to staff.
    if (IS_PUBLIC_SITE) {
      if (!photoFile) {
        setError('Добавьте фото для отправки обращения.');
        return;
      }
      if (!location) {
        setError('Отметьте место на карте.');
        return;
      }
      if (!consent) {
        setError('Подтвердите согласие на обработку персональных данных.');
        return;
      }
      setSaving(true);
      setError(null);
      try {
        const imageUrl = await uploadPhoto(photoFile, { territory: territorySlug });
        const sent = await submitPublicReport({
          territory: territorySlug,
          category: selectedType || result?.type || 'other',
          lat: location.lat,
          lng: location.lng,
          address: address.trim() || null,
          comment: comment.trim() || null,
          image_url: imageUrl,
          consent: true,
        });
        if (sent?.code && sent?.secret) {
          const issued = { code: sent.code, secret: sent.secret };
          rememberTicket(issued);
          setTicket(issued);
        }
        onNewReport?.();
        setSubmitted(true);
      } catch (err) {
        setError(err.message || 'Не удалось отправить обращение.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!user) {
      setError('Чтобы отправить обращение, сначала войдите в аккаунт.');
      onRequireAuth?.('sign-in', 'citizen');
      return;
    }

    if (!photoFile) {
      setError('Добавьте фото для отправки обращения.');
      return;
    }

    if (!AI_PIPELINE_ENABLED && !selectedType) {
      setError('Выберите тип проблемы.');
      return;
    }

    if (AI_PIPELINE_ENABLED && !isResultFresh) {
      setError('Подождите завершения анализа или запустите повторный анализ.');
      return;
    }

    setSaving(true);
    setError(null);

    const collaborationFields = buildCollaborationFields(user);
    const selectedLabel = TYPES.find((type) => type.id === selectedType)?.label;
    const basePayload = {
      // category is the code; type is the label people read.
      type: selectedLabel || result?.detected_issue_title || result?.type || 'Другое',
      category: result?.type || selectedType || 'other',
      detected_issue_title: result?.detected_issue_title,
      severity: result?.severity,
      priority_score: result?.priority_score,
      ai_comment: result?.ai_comment,
      recommended_action: result?.recommended_action,
      estimated_fix_time: result?.estimated_fix_time,
      responsible_dept: result?.responsible_dept,
      risk_for: result?.risk_for,
      duplicate_likely: result?.duplicate_likely,
      suggested_responsible_role: result?.suggested_responsible_role,
      confidence_label: result?.confidence_label,
      address: address.trim() || null,
      comment: comment.trim() || null,
      lat: location?.lat ?? null,
      lng: location?.lng ?? null,
      status: 'new',
      ...collaborationFields,
    };

    // When the browser reports we're offline, skip straight to the queue.
    // We can't upload to Supabase storage without connectivity, and failing
    // fast avoids a 30s hang inside the supabase-js fetch retry.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      try {
        await offlineQueue.enqueue({
          payload: basePayload,
          photoDataUrl: photoPreview,
          photoName: photoFile.name,
        });
        onNewReport?.();
        setSubmitted(true);
      } catch (err) {
        setError(err.message || 'Не удалось сохранить обращение в офлайн-очередь.');
      } finally {
        setSaving(false);
      }
      return;
    }

    try {
      const imageUrl = await uploadPhoto(photoFile);

      await createReport({ ...basePayload, image_url: imageUrl });

      onNewReport?.();
      setSubmitted(true);
    } catch (err) {
      // Network-style failures → fall back to the offline queue so the
      // citizen's work isn't lost. We still surface the error as a notice.
      const looksLikeNetwork =
        err?.isNetworkError ||
        err instanceof TypeError ||
        /network|failed to fetch|load failed/i.test(err?.message || '');

      if (looksLikeNetwork) {
        try {
          await offlineQueue.enqueue({
            payload: basePayload,
            photoDataUrl: photoPreview,
            photoName: photoFile.name,
          });
          onNewReport?.();
          setSubmitted(true);
          setError(null);
          return;
        } catch (queueErr) {
          setError(queueErr.message || 'Не удалось сохранить обращение локально.');
          return;
        } finally {
          setSaving(false);
        }
      }

      setError(err.message || 'Не удалось отправить кейс.');
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setSelectedType('');
    setAddress('');
    setComment('');
    setLocation(null);
    setSubmitted(false);
    setTicket(null);
    setCopied(false);
    setError(null);
    setLoading(false);
    setSaving(false);
    removePhoto();
  }

  if (submitted) {
    const telegramLink = ticket
      ? ticketDeepLink(ticket, process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME)
      : null;
    async function copyTicketLink() {
      const link = `${window.location.origin}/status/${encodeURIComponent(ticket.code)}?s=${ticket.secret}`;
      try {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Clipboard blocked: show the link so it can be copied by hand.
        window.prompt('Скопируйте ссылку', link);
      }
    }
    return (
      <div className="report-tab-root" style={pageStyle}>
        <div style={{ ...cardStyle, textAlign: 'center', padding: '48px 24px' }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: '50%',
              background: '#0b4ea2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              boxShadow: '0 8px 24px rgba(15,23,42,0.25)',
            }}
          >
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#fff"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: 22, fontWeight: 700, color: '#0f172a' }}>
            {ticket ? 'Обращение принято' : 'Обращение отправлено'}
          </h2>
          {ticket && (
            <div style={{ margin: '0 0 20px' }}>
              <div style={{ fontSize: 36, fontWeight: 700, color: '#0b4ea2', letterSpacing: 1 }}>
                {ticket.code}
              </div>
              <p style={{ margin: '6px 0 14px', fontSize: 14, color: '#64748b' }}>
                Сохраните номер — по нему можно узнать статус
              </p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                <button onClick={copyTicketLink} style={btnSecondary}>
                  {copied ? 'Скопировано' : 'Скопировать ссылку'}
                </button>
                <a href="/my" style={{ ...btnSecondary, textDecoration: 'none' }}>
                  Мои обращения
                </a>
                {telegramLink && (
                  <a
                    href={telegramLink}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...btnSecondary, textDecoration: 'none' }}
                  >
                    Подписаться в Telegram
                  </a>
                )}
              </div>
            </div>
          )}
          <p style={{ margin: '0 0 20px', fontSize: 14, color: '#64748b', lineHeight: 1.7 }}>
            {isBusinessAuthor
              ? 'Заявка подрядчика оформлена и направлена на совместную обработку с акиматом.'
              : ticket
                ? 'Сохраните номер: по нему видно, как идёт работа.'
                : 'Обращение принято и направлено в работу.'}
          </p>

          {successDossier?.hasTriage && (
            <div
              style={{
                margin: '0 auto 24px',
                maxWidth: 440,
                padding: '16px 18px',
                borderRadius: 14,
                background: '#eef4fc',
                border: '1px solid #b9d3f2',
                textAlign: 'left',
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  color: '#0b4ea2',
                  fontWeight: 800,
                  marginBottom: 6,
                }}
              >
                Сводка
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>
                {successDossier.diagnosisTitle}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <SummaryBadge tone={successDossier.severity}>
                  {successDossier.severity.label}
                </SummaryBadge>
                <SummaryBadge tone={successDossier.confidence}>
                  {successDossier.confidence.shortLabel}
                </SummaryBadge>
                <SummaryBadge tone={successDossier.suggestedRole}>
                  {successDossier.suggestedRole.label}
                </SummaryBadge>
              </div>
              <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.65 }}>
                {successDossier.aiComment}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button onClick={reset} style={btnPrimary}>
              Подать ещё одно обращение
            </button>
            {botLink && <TelegramLink href={botLink} />}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="report-tab-root" style={pageStyle}>
      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: '#0f172a' }}>
            Сообщить о проблеме
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: '#64748b' }}>
            Добавьте фото, выберите тип и укажите место. Дальше обращение идёт по правилам.
          </p>
        </div>
        {botLink && <TelegramLink href={botLink} />}
      </div>

      {isBusinessAuthor && (
        <div
          style={{
            background: '#eef4fc',
            border: '1px solid #b9d3f2',
            borderRadius: 14,
            padding: '14px 16px',
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: '#0a4188',
              marginBottom: 6,
            }}
          >
            Совместная работа
          </div>
          <div style={{ fontSize: 14, color: '#475569', lineHeight: 1.65 }}>
            Обращение от подрядчика сразу попадает в совместную работу с акиматом.
          </div>
        </div>
      )}

      <div className="report-card" style={cardStyle}>
        <SectionTitle>
          Фото <span style={{ color: '#ef4444' }}>*</span>
        </SectionTitle>

        <div
          className={`report-photo-dropzone${photoPreview ? ' is-ready' : ''}`}
          onClick={() => fileInputRef.current?.click()}
          style={{
            border: '2px dashed #e5e8ef',
            borderRadius: 14,
            padding: photoPreview ? 0 : 32,
            textAlign: 'center',
            cursor: 'pointer',
            overflow: 'hidden',
            background: photoPreview ? 'none' : '#f8f9fb',
            transition: 'all 0.2s',
          }}
        >
          {photoPreview ? (
            <img
              src={photoPreview}
              alt="preview"
              style={{ width: '100%', height: 220, objectFit: 'cover', display: 'block' }}
            />
          ) : (
            <>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 14,
                  background: '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 12px',
                }}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>
                Загрузите фото проблемы
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>Фото обязательно · JPG PNG WEBP</div>
            </>
          )}
        </div>

        {photoPreview && (
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={btnSecondary}
            >
              Заменить
            </button>
            <button
              type="button"
              onClick={removePhoto}
              style={{
                ...btnSecondary,
                color: '#ef4444',
                borderColor: '#fecaca',
                background: '#fef2f2',
              }}
            >
              Удалить
            </button>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handlePhotoChange}
        />
      </div>

      <div className="report-card" style={cardStyle}>
        <SectionTitle>Тип проблемы</SectionTitle>
        <div
          className="report-type-grid"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}
        >
          {TYPES.map((type) => (
            <div
              key={type.id}
              onClick={() => setSelectedType(type.id)}
              style={{
                padding: '16px 12px',
                border: selectedType === type.id ? '2px solid #0f172a' : '1.5px solid #e5e8ef',
                borderRadius: 14,
                textAlign: 'center',
                cursor: 'pointer',
                background: selectedType === type.id ? '#f1f5f9' : 'rgba(255,255,255,0.85)',
                transition: 'all .2s',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                color: selectedType === type.id ? '#0f172a' : '#9ca3af',
              }}
            >
              {type.icon}
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color: selectedType === type.id ? '#0f172a' : '#6b7280',
                }}
              >
                {type.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="report-card" style={cardStyle}>
        <SectionTitle>Адрес</SectionTitle>

        <div style={{ position: 'relative', marginBottom: 14 }}>
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#94a3b8"
            strokeWidth="2.5"
            strokeLinecap="round"
            style={{
              position: 'absolute',
              left: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              pointerEvents: 'none',
            }}
          >
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
            <circle cx="12" cy="10" r="3" />
          </svg>
          <input
            type="text"
            placeholder="Улица и дом или ориентир"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            style={inputStyle}
          />
        </div>

        <div>
          <label
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: '#374151',
              marginBottom: 8,
              display: 'block',
            }}
          >
            Отметьте на карте
          </label>
          <div
            ref={mapRef}
            style={{
              height: 220,
              borderRadius: 14,
              overflow: 'hidden',
              border: '1px solid #e5e8ef',
            }}
          />
          {location && (
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: '#0b4ea2',
                display: 'flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#0b4ea2"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Место отмечено: {address}
            </div>
          )}
        </div>
      </div>

      <div className="report-card" style={cardStyle}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 4,
          }}
        >
          <SectionTitle>Описание</SectionTitle>
          <VoiceInput
            onTranscript={(text) => setComment((prev) => (prev ? prev + ' ' + text : text))}
            disabled={loading}
          />
        </div>
        <textarea
          rows={4}
          placeholder="Коротко опишите проблему или нажмите микрофон для голосового ввода на казахском/русском."
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          style={textareaStyle}
        />
        <div style={{ marginTop: 10, fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
          Описание необязательно, но помогает быстрее разобраться.
        </div>
      </div>

      {!AI_PIPELINE_ENABLED ? (
        <InfoBanner
          tone={canSubmit ? 'success' : hasPhoto ? 'warning' : 'neutral'}
          title={
            !hasPhoto
              ? 'Загрузите фото'
              : !selectedType
                ? 'Выберите тип проблемы'
                : 'Готово к отправке'
          }
          text={
            !hasPhoto
              ? 'Начните с фотографии проблемы.'
              : !selectedType
                ? 'Тип проблемы определяет, кто получит обращение.'
                : 'Обращение уйдёт ответственным автоматически, по правилам.'
          }
        />
      ) : (
        <InfoBanner
          tone={
            !hasPhoto
              ? 'neutral'
              : isPreparingPhoto
                ? 'info'
                : loading
                  ? 'info'
                  : isResultFresh
                    ? 'success'
                    : hasContext
                      ? 'info'
                      : 'warning'
          }
          title={
            !hasPhoto
              ? 'Загрузите фото'
              : isPreparingPhoto
                ? 'Подготовка изображения'
                : loading
                  ? 'Анализ обращения'
                  : isResultFresh
                    ? 'Готово к отправке'
                    : hasContext
                      ? 'Анализ запускается автоматически'
                      : 'Заполните детали обращения'
          }
          text={
            !hasPhoto
              ? 'Начните с фотографии проблемы — это ускорит обработку обращения.'
              : isPreparingPhoto
                ? 'Подготавливаем изображение для анализа.'
                : loading
                  ? 'Система определяет категорию, приоритет и маршрут исполнения.'
                  : isResultFresh
                    ? 'Обращение проанализировано. Определены приоритет, маршрут и план действий.'
                    : hasContext
                      ? 'Через мгновение система подготовит обращение к отправке.'
                      : 'Укажите тип проблемы, адрес или добавьте описание.'
          }
        />
      )}

      {error && (
        <div style={errorStyle}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#ef4444"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          {error}
        </div>
      )}

      {(result || loading || !AI_PIPELINE_ENABLED) && (
        <div className="report-card" style={{ ...cardStyle, padding: 18 }}>
          {AI_PIPELINE_ENABLED && !IS_PUBLIC_SITE && (
            <LivePipelineTrace
              steps={pipelineSteps}
              loading={loading}
              totalLatency={pipelineLatency}
              streamMode={traceMode}
              fallbackNotice={traceFallbackNotice}
            />
          )}

          {result && <AITriagePanel data={result} title="Сводка по обращению" />}

          {(!offlineQueue.isOnline || offlineQueue.pendingCount > 0) && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid',
                borderColor: offlineQueue.isOnline ? '#bae6fd' : '#fed7aa',
                background: offlineQueue.isOnline ? '#f0f9ff' : '#fff7ed',
                color: offlineQueue.isOnline ? '#0369a1' : '#9a3412',
                fontSize: 13,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: offlineQueue.isOnline ? '#0ea5e9' : '#f97316',
                  }}
                />
                {offlineQueue.isOnline
                  ? `В очереди ${offlineQueue.pendingCount} обращений — отправим автоматически`
                  : `Нет сети. Обращения сохраняются локально${offlineQueue.pendingCount ? ` (в очереди: ${offlineQueue.pendingCount})` : ''}.`}
              </div>
              {offlineQueue.isOnline && offlineQueue.pendingCount > 0 && (
                <button
                  type="button"
                  onClick={() => offlineQueue.flush()}
                  disabled={offlineQueue.flushing}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 14,
                    border: '1px solid #0369a1',
                    background: '#fff',
                    color: '#0369a1',
                    fontSize: 12,
                    cursor: offlineQueue.flushing ? 'default' : 'pointer',
                    opacity: offlineQueue.flushing ? 0.55 : 1,
                  }}
                >
                  {offlineQueue.flushing ? 'Отправка…' : 'Отправить сейчас'}
                </button>
              )}
            </div>
          )}

          {IS_PUBLIC_SITE && (
            <label
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
                fontSize: 14,
                lineHeight: 1.5,
                color: '#111827',
                marginBottom: 12,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0 }}
              />
              <span>
                Даю согласие на обработку моих персональных данных (фото, место, текст обращения) в
                соответствии с Законом РК «О персональных данных и их защите».{' '}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#0b4ea2', textDecoration: 'underline' }}
                >
                  Как мы обрабатываем данные
                </a>
              </span>
            </label>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {AI_PIPELINE_ENABLED && (
              <button
                onClick={() => runAnalyze(contextSignature, true)}
                disabled={!canManualAnalyze}
                style={{
                  ...btnSecondary,
                  borderColor: '#b9d3f2',
                  color: '#0a4188',
                  background: '#eef4fc',
                  opacity: canManualAnalyze ? 1 : 0.55,
                }}
              >
                {loading ? 'Переанализируем...' : 'Переанализировать'}
              </button>
            )}

            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              style={{
                ...btnPrimary,
                flex: 1,
                minWidth: 220,
                opacity: canSubmit ? 1 : 0.65,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              {saving ? (
                <>
                  <div style={spinnerStyle} />
                  Отправляем обращение...
                </>
              ) : (
                <>
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  >
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                  Отправить обращение
                </>
              )}
            </button>
          </div>

          {isResultStale && (
            <div
              style={{
                marginTop: 12,
                fontSize: 12,
                color: '#92400e',
                background: '#fffbeb',
                border: '1px solid #fde68a',
                borderRadius: 10,
                padding: '10px 12px',
              }}
            >
              Данные обращения изменились. Дождитесь завершения повторного анализа.
            </div>
          )}
        </div>
      )}

      {AI_PIPELINE_ENABLED && !result && canManualAnalyze && !loading && (
        <button
          onClick={() => runAnalyze(contextSignature, true)}
          style={{
            ...btnSecondary,
            width: '100%',
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            background: '#fff',
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          Запустить анализ сейчас
        </button>
      )}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes traceSweep {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .report-photo-dropzone:not(.is-ready):hover {
          border-color: #94a3b8 !important;
          background: #f8f9fb !important;
        }
        input:focus, textarea:focus {
          border-color: #94a3b8 !important;
          box-shadow: 0 0 0 3px rgba(15,23,42,0.06);
          outline: none;
        }
      `}</style>
    </div>
  );
}

/** Secondary link that opens the resident bot on the chosen territory. */
function TelegramLink({ href }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      style={{
        ...btnSecondary,
        color: '#0b4ea2',
        textDecoration: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        whiteSpace: 'nowrap',
      }}
    >
      Написать в Telegram
    </a>
  );
}

function SectionTitle({ children }) {
  return (
    <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginBottom: 14 }}>
      {children}
    </div>
  );
}

function SummaryBadge({ tone, children }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '5px 10px',
        borderRadius: 999,
        background: tone.bg,
        color: tone.color,
        border: `1px solid ${tone.border}`,
        fontSize: 12,
        fontWeight: 700,
      }}
    >
      {children}
    </span>
  );
}

function InfoBanner({ tone, title, text }) {
  const palette = {
    neutral: { bg: '#f8f9fb', border: '#e5e8ef', title: '#334155', text: '#64748b' },
    info: { bg: '#eff6ff', border: '#bfdbfe', title: '#1d4ed8', text: '#475569' },
    success: { bg: '#f0fdf4', border: '#bbf7d0', title: '#15803d', text: '#475569' },
    warning: { bg: '#fff7ed', border: '#fed7aa', title: '#c2410c', text: '#7c2d12' },
  }[tone];

  return (
    <div
      style={{
        borderRadius: 14,
        border: `1px solid ${palette.border}`,
        background: palette.bg,
        padding: '14px 16px',
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 800, color: palette.title, marginBottom: 4 }}>
        {title}
      </div>
      <div style={{ fontSize: 13, color: palette.text, lineHeight: 1.65 }}>{text}</div>
    </div>
  );
}

const pageStyle = {
  maxWidth: 760,
  margin: '0 auto',
  padding: '32px 24px',
  fontFamily: "'Inter', 'DM Sans', system-ui, sans-serif",
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
};

const cardStyle = {
  background: 'rgba(255,255,255,0.85)',
  border: '1px solid #e5e8ef',
  borderRadius: 14,
  padding: 24,
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
};

const inputStyle = {
  width: '100%',
  paddingLeft: 36,
  paddingRight: 14,
  height: 44,
  borderRadius: 10,
  border: '1px solid #e5e8ef',
  fontSize: 14,
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  color: '#0f172a',
  background: '#fff',
  transition: 'border-color 0.15s',
};

const textareaStyle = {
  width: '100%',
  padding: '12px 14px',
  borderRadius: 10,
  border: '1px solid #e5e8ef',
  fontSize: 14,
  resize: 'vertical',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  color: '#0f172a',
  lineHeight: 1.65,
  transition: 'border-color 0.15s',
};

const btnPrimary = {
  background: '#0b4ea2',
  color: '#fff',
  border: 'none',
  borderRadius: 10,
  padding: '12px 24px',
  fontSize: 14,
  fontWeight: 700,
  cursor: 'pointer',
  transition: 'opacity 0.15s',
};

const btnSecondary = {
  background: '#fff',
  color: '#64748b',
  border: '1px solid #e5e8ef',
  borderRadius: 10,
  padding: '10px 16px',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
};

const errorStyle = {
  background: '#fef2f2',
  border: '1px solid #fecaca',
  borderRadius: 10,
  padding: '10px 14px',
  fontSize: 13,
  color: '#ef4444',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
};

const spinnerStyle = {
  width: 14,
  height: 14,
  border: '2px solid rgba(255,255,255,0.3)',
  borderTopColor: '#fff',
  borderRadius: '50%',
  animation: 'spin 0.7s linear infinite',
  flexShrink: 0,
};
