/**
 * CityEye AI Pipeline  –  multi-step triage engine.
 *
 * Steps:
 *   0  INPUT    – normalise raw request + optional OCR / STT
 *   1  CLASSIFY – Qwen 3.5 determines type, severity, comment
 *   2  EMBED    – Embedder vectorises report text
 *   3  DEDUP    – search Supabase for nearby + semantically similar reports
 *   4  ROUTE    – LLM + knowledge-base rules decide department & route
 *   5  SCORE    – weighted composite priority score
 *   6  EXPLAIN  – assemble explainability trace
 *
 * Every step is traced via Langfuse so judges can see the full pipeline.
 */

import {
  chatCompletion,
  getEmbedding,
  rerank,
  ocrImage,
  computePriorityScore,
  isConfigured,
  isOcrConfigured,
} from './alemServices.js';
import { normalizeProblemType, buildReportGuidance } from './assistantKnowledge.js';
import { getRoutingContext, isRagConfigured } from './ragService.js';
import {
  buildRoutingContext,
  buildKBPromptBlock,
  detectStreetCategory,
  getSeasonalContext,
} from './almatyKnowledge.js';
import {
  classifierExemplarsEnabled,
  knnFastPathEnabled,
  fetchExemplars,
  knnPredict,
  formatExemplarsForPrompt,
} from './classifierTraining.js';
import {
  caseMemoryEnabled,
  fetchSimilarResolvedCases,
  summarizeCaseHistory,
  formatCaseHistoryForPrompt,
  deriveRoutingHints,
} from './caseMemory.js';
import { computeCalibratedConfidence, CONFIDENCE_LABEL_LEGACY } from './confidence.js';
import { Budget, NO_BUDGET } from './budget.js';

const DEFAULT_DEADLINE_MS = 25_000;
// Margin = roughly how long the *next* optional step typically takes. If
// less than this remains we skip the step rather than start it and time
// out mid-execution.
const STEP_MARGIN_MS = {
  dedup: 1500,
  case_history: 1500,
  rag: 2500,
  explain_llm: 3000,
};

/* ------------------------------------------------------------------ */
/*  Langfuse tracing (lightweight wrapper – works even without key)    */
/* ------------------------------------------------------------------ */

let Langfuse = null;
let langfuseClient = null;

async function initLangfuse() {
  if (langfuseClient) return langfuseClient;
  if (!process.env.LANGFUSE_SECRET_KEY) return null;
  try {
    const mod = await import('langfuse');
    Langfuse = mod.Langfuse;
    langfuseClient = new Langfuse({
      secretKey: process.env.LANGFUSE_SECRET_KEY,
      publicKey: process.env.LANGFUSE_PUBLIC_KEY,
      baseUrl: process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com',
    });
    return langfuseClient;
  } catch {
    console.warn('Langfuse SDK not installed – tracing disabled');
    return null;
  }
}

/** Create a trace (or noop stub). */
async function createTrace(name, metadata) {
  const lf = await initLangfuse();
  if (!lf) {
    // return a lightweight stub so callers don't need null checks
    const noop = () => noopSpan;
    const noopSpan = { span: noop, generation: noop, end: noop, update: noop };
    return { trace: noopSpan, flush: async () => {} };
  }
  const trace = lf.trace({ name, metadata });
  return { trace, flush: () => lf.flushAsync() };
}

/* ------------------------------------------------------------------ */
/*  Shared helpers                                                     */
/* ------------------------------------------------------------------ */

const TYPE_LABELS = {
  road: 'дорожный дефект',
  lighting: 'неисправность освещения',
  waste: 'санитарная проблема',
  greenery: 'проблема благоустройства',
  utilities: 'коммунальная проблема',
  parking: 'нарушение парковки',
  vandal: 'следы вандализма',
  other: 'городская проблема',
};

function extractJson(text) {
  if (!text) return null;
  const clean = text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/```json/gi, '```')
    .replace(/```[\r\n]?/g, '')
    .trim();
  const m = clean.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}

function normSeverity(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('крит') || s === 'critical') return 'critical';
  if (s.includes('выс') || s === 'high') return 'high';
  if (s.includes('низ') || s === 'low') return 'low';
  return 'medium';
}

function normRoute(v, fallback = 'government') {
  const s = String(v || '').toLowerCase();
  if (['government', 'business', 'shared'].includes(s)) return s;
  if (s.includes('аким') || s.includes('gov')) return 'government';
  if (s.includes('бизнес') || s.includes('business')) return 'business';
  if (s.includes('совмест') || s.includes('shared')) return 'shared';
  return fallback;
}

function aggregateUsage(calls) {
  // chatCompletionDetailed emits `{ text, provider, model, usage, fallback_used }`
  // — earlier versions of this aggregator read `c.prompt_tokens` directly,
  // which silently always evaluates to undefined → 0. Pull from `c.usage`
  // first, fall back to top-level fields for older shapes / synthetic
  // entries from cache.
  const tokensFrom = (c) => {
    const u = c?.usage || c || {};
    return {
      prompt: Number(u.prompt_tokens ?? u.input_tokens ?? 0) || 0,
      completion: Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0,
      total: Number(u.total_tokens ?? 0) || 0,
    };
  };

  const safeCalls = Array.isArray(calls) ? calls.filter(Boolean) : [];
  if (safeCalls.length === 0) {
    return {
      total_calls: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      fallback_used: false,
      providers: [],
      calls: [],
    };
  }
  let prompt = 0,
    completion = 0,
    total = 0,
    fallback = false;
  const providers = new Set();
  for (const c of safeCalls) {
    const t = tokensFrom(c);
    prompt += t.prompt;
    completion += t.completion;
    total += t.total;
    if (c.fallback_used) fallback = true;
    if (c.provider) providers.add(c.provider);
  }
  return {
    total_calls: safeCalls.length,
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total || prompt + completion,
    fallback_used: fallback,
    providers: [...providers],
    calls: safeCalls,
  };
}

function ruleBasedRoute(type, reporterRole) {
  if (reporterRole === 'business') return 'shared';
  if (['road', 'lighting', 'utilities', 'greenery'].includes(type)) return 'government';
  if (['parking', 'vandal', 'waste'].includes(type)) return 'shared';
  return 'government';
}

/* ------------------------------------------------------------------ */
/*  STEP 0  –  INPUT normalisation                                     */
/* ------------------------------------------------------------------ */

async function stepInput(ctx, span) {
  const s = span.span({ name: 'step_0_input', metadata: { has_image: ctx.imagePresent } });
  const start = Date.now();

  // If image URL provided, run OCR + vision classification
  let ocrText = '';
  let visionType = null;
  let visionSeverity = null;
  let visionDescription = '';

  if (ctx.imageUrl && isOcrConfigured()) {
    try {
      const ocrResult = await ocrImage(ctx.imageUrl);
      ocrText = ocrResult.text || '';
      visionType = ocrResult.vision_type || null;
      visionSeverity = ocrResult.vision_severity || null;
      visionDescription = ocrResult.vision_description || '';
    } catch (err) {
      console.warn('OCR failed:', err.message);
    }
  }

  const result = {
    ...ctx,
    ocrText,
    visionType,
    visionSeverity,
    visionDescription,
    combinedText: [ctx.comment, ctx.address, ocrText].filter(Boolean).join(' | '),
  };

  s.end({
    output: {
      ocrText: ocrText.slice(0, 200),
      visionType,
      visionSeverity,
      latency_ms: Date.now() - start,
    },
  });
  return result;
}

/* ------------------------------------------------------------------ */
/*  STEP 1  –  CLASSIFY via Qwen 3.5                                   */
/* ------------------------------------------------------------------ */

async function stepClassify(ctx, supabase, span, onUsage, signal = null) {
  const s = span.span({ name: 'step_1_classify' });
  const start = Date.now();

  // Retrieve verified exemplars from the training set (kNN over embeddings).
  // We compute the query embedding lazily here; getEmbedding is LRU-cached,
  // so the parallel stepEmbed call downstream reuses the same vector for free.
  let exemplars = [];
  let classifierSource = 'zero_shot_llm';
  let knnHit = null;

  if (classifierExemplarsEnabled() && supabase && isConfigured()) {
    const queryText = ctx.combinedText || ctx.comment || ctx.address || '';
    if (queryText) {
      try {
        const queryEmbedding = await getEmbedding(queryText);
        if (Array.isArray(queryEmbedding) && queryEmbedding.length > 0) {
          exemplars = await fetchExemplars({
            supabase,
            embedding: queryEmbedding,
            topK: 8,
            minSimilarity: 0.55,
          });

          if (knnFastPathEnabled()) {
            knnHit = knnPredict(exemplars, {
              topSimilarity: 0.88,
              agreementRatio: 0.6,
              minNeighbors: 3,
            });
          }
        }
      } catch (err) {
        console.warn('Classifier exemplar retrieval failed:', err.message);
      }
    }
  }

  // kNN fast path: neighbours agree with high similarity → skip the LLM call
  // for the `type` field and only use LLM for the narrative fields.
  if (knnHit) {
    classifierSource = 'knn_fastpath';
    const type = normalizeProblemType(knnHit.type);
    // vision severity is still the best hint we have without an LLM call
    const severity = normSeverity(ctx.visionSeverity);

    const result = {
      type,
      severity,
      detected_issue_title: `${TYPE_LABELS[type] || 'городская проблема'}`,
      ai_comment: '',
      risk_for: '',
      recommended_action: '',
      estimated_fix_time: '',
      responsible_dept: '',
      classifier_source: classifierSource,
      classifier_meta: {
        knn_support: knnHit.support,
        knn_neighbors: knnHit.totalNeighbors,
        knn_top_similarity: Number(knnHit.topSimilarity.toFixed(4)),
      },
    };

    s.end({
      output: { type, severity, source: classifierSource },
      metadata: { latency_ms: Date.now() - start, knn: knnHit },
    });
    return result;
  }

  const exemplarBlock = exemplars.length > 0 ? formatExemplarsForPrompt(exemplars, 5) : '';
  if (exemplarBlock) classifierSource = 'few_shot_llm';

  const ocrHint = ctx.ocrText ? `\n- OCR с фото: ${ctx.ocrText.slice(0, 300)}` : '';
  const visionHint = ctx.visionType
    ? `\n- AI-классификация фото: тип="${ctx.visionType}", описание="${ctx.visionDescription || ''}"`
    : '';

  // Almaty KB: сезонный контекст + категория улицы
  const seasonal = getSeasonalContext();
  const streetCat = detectStreetCategory(ctx.address || '');
  const streetCatLabel =
    streetCat === 'A' ? 'магистральная (А)' : streetCat === 'B' ? 'городская (Б)' : 'местная';
  const kbHint = `\n- Сезон (месяц ${new Date().getMonth() + 1}): ${seasonal.context}\n- Категория улицы: ${streetCatLabel}\n- Типично для сезона: ${seasonal.topTypes.join(', ')}`;

  const prompt = `/no_think
Ты классифицируешь городские обращения жителей Алматы. Верни ТОЛЬКО JSON.

ФОРМАТ:
{"type":"road|lighting|waste|greenery|utilities|parking|vandal|other","severity":"critical|high|medium|low","detected_issue_title":"диагноз до 10 слов","ai_comment":"что произошло и что делать (2-3 предложения)","risk_for":"кто под риском","recommended_action":"конкретное действие","estimated_fix_time":"срок устранения","responsible_dept":"отдел акимата"}

ПРИМЕРЫ:
Вход: Описание: "Огромная яма на дороге, чуть колесо не потерял", Адрес: "ул. Абая 150", Фото: да
Выход: {"type":"road","severity":"high","detected_issue_title":"Глубокая яма на проезжей части","ai_comment":"На проезжей части образовалась глубокая выбоина, представляющая опасность для транспорта. Необходим срочный ямочный ремонт.","risk_for":"Водители и пассажиры","recommended_action":"Ямочный ремонт асфальтового покрытия","estimated_fix_time":"1-3 дня","responsible_dept":"Управление городской мобильности"}

Вход: Описание: "Не горят фонари уже неделю, темно и страшно ходить", Адрес: "мкр. Орбита-2", Фото: нет
Выход: {"type":"lighting","severity":"medium","detected_issue_title":"Неработающее уличное освещение","ai_comment":"Уличные фонари не функционируют более 7 дней. Создаёт дискомфорт и угрозу безопасности для пешеходов в тёмное время суток.","risk_for":"Пешеходы, жители микрорайона","recommended_action":"Диагностика электросети и замена ламп/блоков питания","estimated_fix_time":"3-5 дней","responsible_dept":"Контур уличного освещения"}

Вход: Описание: "Прорвало трубу, вода хлещет на улицу", Адрес: "ул. Жандосова 55", Фото: да
Выход: {"type":"utilities","severity":"critical","detected_issue_title":"Прорыв водопроводной трубы","ai_comment":"Аварийный прорыв трубы водоснабжения с активным затоплением проезжей части. Требуется экстренная реакция аварийной бригады для перекрытия и ремонта.","risk_for":"Жители ближайших домов, водители","recommended_action":"Экстренное перекрытие участка и вызов аварийной бригады","estimated_fix_time":"2-6 часов","responsible_dept":"Аварийно-коммунальный штаб"}

ТЕПЕРЬ КЛАССИФИЦИРУЙ:
Тип: ${ctx.problemType || 'не указан'}
Адрес: ${ctx.address || 'не указан'}
Описание: ${ctx.comment || 'не указано'}
Кто подал: ${ctx.reporterRole || 'citizen'}
Фото: ${ctx.imagePresent ? 'да' : 'нет'}${ocrHint}${visionHint}${kbHint}${exemplarBlock}`;

  let classification = null;
  try {
    const raw = await chatCompletion({
      system:
        'Ты — AI-анализатор городских проблем акимата Алматы. Классифицируй обращение точно по type и severity. Отвечай ТОЛЬКО JSON, без рассуждений и пояснений.',
      user: prompt,
      onUsage,
      signal,
    });
    classification = extractJson(raw);
  } catch (err) {
    console.warn('Classify LLM failed:', err.message);
  }

  // Normalise — use LLM classification > user-provided type > vision type > other
  const type = normalizeProblemType(classification?.type || ctx.problemType || ctx.visionType);
  // Severity: LLM > vision hint > default medium
  const severity = normSeverity(classification?.severity || ctx.visionSeverity);

  const result = {
    type,
    severity,
    detected_issue_title:
      classification?.detected_issue_title || `${TYPE_LABELS[type] || 'городская проблема'}`,
    ai_comment: classification?.ai_comment || '',
    risk_for: classification?.risk_for || '',
    recommended_action: classification?.recommended_action || '',
    estimated_fix_time: classification?.estimated_fix_time || '',
    responsible_dept: classification?.responsible_dept || '',
    classifier_source: classifierSource,
    classifier_meta: {
      exemplar_count: exemplars.length,
      top_similarity: exemplars[0]?.similarity ? Number(exemplars[0].similarity.toFixed(4)) : null,
    },
  };

  s.end({
    output: { type, severity, has_llm_response: !!classification, source: classifierSource },
    metadata: { latency_ms: Date.now() - start, exemplar_count: exemplars.length },
  });
  return result;
}

/* ------------------------------------------------------------------ */
/*  STEP 2  –  EMBED report text                                       */
/* ------------------------------------------------------------------ */

async function stepEmbed(ctx, span) {
  const s = span.span({ name: 'step_2_embed' });
  const start = Date.now();

  let embedding = [];
  const text = ctx.combinedText || ctx.comment || ctx.address || '';
  if (text && isConfigured()) {
    try {
      embedding = await getEmbedding(text);
    } catch (err) {
      console.warn('Embedding failed:', err.message);
    }
  }

  s.end({ metadata: { latency_ms: Date.now() - start, vector_dim: embedding.length } });
  return { embedding };
}

/* ------------------------------------------------------------------ */
/*  STEP 3  –  DEDUP  find similar reports                             */
/* ------------------------------------------------------------------ */

async function stepDedup(ctx, classification, embedding, supabase, span) {
  const s = span.span({ name: 'step_3_dedup' });
  const start = Date.now();

  let duplicateLikely = false;
  let similarCount = 0;
  let similarReports = [];
  let dedupMethod = 'none';

  const hasGeo = ctx.lat != null && ctx.lng != null;

  if (supabase) {
    try {
      let candidates = [];

      if (hasGeo) {
        // Path A: Geo-based — same type within 200m in last 7 days
        const latDelta = 0.0025;
        const lngDelta = 0.0025 / Math.max(Math.cos((ctx.lat * Math.PI) / 180), 0.3);

        const { data } = await supabase
          .from('reports')
          .select('id, title, address, type, severity, status, created_at, lat, lng')
          .eq('type', classification.type)
          .not('lat', 'is', null)
          .not('lng', 'is', null)
          .gte('lat', ctx.lat - latDelta)
          .lte('lat', ctx.lat + latDelta)
          .gte('lng', ctx.lng - lngDelta)
          .lte('lng', ctx.lng + lngDelta)
          .not('status', 'in', '("resolved","verified","rejected")')
          .gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString())
          .limit(20);

        if (data?.length > 0) {
          candidates = data.filter((r) => {
            if (r.lat == null || r.lng == null) return false;
            const dLat = (r.lat - ctx.lat) * 111320;
            const dLng = (r.lng - ctx.lng) * 111320 * Math.cos((ctx.lat * Math.PI) / 180);
            return Math.sqrt(dLat * dLat + dLng * dLng) < 200;
          });
          dedupMethod = 'geo';
        }
      }

      // Path B: Text-only semantic dedup (when no geo, or geo found nothing)
      if (candidates.length === 0 && (ctx.combinedText || ctx.comment)) {
        const { data: textCandidates } = await supabase
          .from('reports')
          .select('id, title, address, type, severity, status, created_at, lat, lng')
          .eq('type', classification.type)
          .not('status', 'in', '("resolved","verified","rejected")')
          .gte('created_at', new Date(Date.now() - 14 * 86400000).toISOString())
          .order('created_at', { ascending: false })
          .limit(30);

        if (textCandidates?.length > 0) {
          candidates = textCandidates;
          dedupMethod = hasGeo ? 'geo+text_fallback' : 'text_only';
        }
      }

      // Run reranker on candidates for semantic matching
      if (candidates.length > 0) {
        const queryText = ctx.combinedText || ctx.comment || '';

        if (queryText) {
          try {
            const docs = candidates.map((r) => `${r.title || ''} ${r.address || ''}`);
            const ranked = await rerank({
              query: queryText,
              documents: docs,
              topN: 5,
            });
            // Higher threshold for text-only (0.8) vs geo-confirmed (0.7)
            const threshold = dedupMethod === 'text_only' ? 0.8 : 0.7;
            similarReports = ranked
              .filter((r) => r.relevance_score > threshold)
              .map((r) => candidates[r.index]);
            duplicateLikely = similarReports.length > 0;
            similarCount = similarReports.length;
          } catch {
            // reranker failed – fall back to candidate count for geo, skip for text-only
            if (dedupMethod === 'geo') {
              duplicateLikely = candidates.length > 0;
              similarCount = candidates.length;
            }
          }
        } else if (dedupMethod === 'geo') {
          duplicateLikely = candidates.length > 0;
          similarCount = candidates.length;
        }
      }
    } catch (err) {
      console.warn('Dedup query failed:', err.message);
    }
  }

  s.end({
    output: {
      duplicate_likely: duplicateLikely,
      similar_count: similarCount,
      dedup_method: dedupMethod,
    },
    metadata: { latency_ms: Date.now() - start },
  });

  return { duplicateLikely, similarCount, similarReports };
}

/* ------------------------------------------------------------------ */
/*  STEP 4  –  ROUTE  decide responsible party                         */
/* ------------------------------------------------------------------ */

async function stepRoute(
  ctx,
  classification,
  dedup,
  embedding,
  supabase,
  span,
  budget = NO_BUDGET,
) {
  const s = span.span({ name: 'step_4_route' });
  const start = Date.now();

  // Almaty KB: детерминированный маршрут на основе реальных данных акимата
  const kbCtx = buildRoutingContext({
    type: classification.type,
    severity: classification.severity,
    address: ctx.address || '',
    reporterRole: ctx.reporterRole || 'citizen',
    lat: ctx.lat,
    lng: ctx.lng,
  });

  // KB даёт точный ответ без LLM — используем как основу
  const kbRoute = kbCtx.route;
  const ruleRoute = ruleBasedRoute(classification.type, ctx.reporterRole);

  // Обогащаем classification данными из KB (реальные отделы, SLA)
  classification.responsible_dept = classification.responsible_dept || kbCtx.primaryDepartment;
  classification.estimated_fix_time = classification.estimated_fix_time || kbCtx.slaText;

  // Case-based reasoning: тянем K похожих закрытых кейсов того же типа
  // и вычисляем эмпирический срок + фактического исполнителя.
  let caseHistory = summarizeCaseHistory([]);
  let routingHints = deriveRoutingHints(caseHistory, kbCtx);
  if (caseMemoryEnabled() && supabase && Array.isArray(embedding) && embedding.length > 0) {
    if (budget.exceededBy(STEP_MARGIN_MS.case_history)) {
      budget.skip('case_history', 'budget_exceeded');
    } else {
      try {
        const rows = await fetchSimilarResolvedCases({
          supabase,
          embedding,
          type: classification.type,
          topK: 5,
          minSimilarity: 0.6,
        });
        caseHistory = summarizeCaseHistory(rows);
        routingHints = deriveRoutingHints(caseHistory, kbCtx);
      } catch (err) {
        console.warn('Case memory failed:', err.message);
      }
    }
  }

  // Опциональный RAG для дополнительного контекста (не блокирующий)
  let ragContext = '';
  let ragUsed = false;
  if (isRagConfigured()) {
    if (budget.exceededBy(STEP_MARGIN_MS.rag)) {
      budget.skip('rag', 'budget_exceeded');
    } else
      try {
        ragContext = await getRoutingContext({
          type: classification.type,
          severity: classification.severity,
          address: ctx.address,
          reporterRole: ctx.reporterRole,
          aiComment: classification.ai_comment,
        });
        ragUsed = ragContext.length > 0;
      } catch (err) {
        console.warn('RAG retrieval failed:', err.message);
      }
  }

  // LLM уточняет только когда есть дополнительный RAG-контекст или дубликаты
  let aiRoute = kbRoute;
  let routeReasoning = kbCtx.reasoning;

  // LLM вызывается если есть противоречие с KB, дубликаты, RAG или хронический backlog.
  const needsLLM =
    (ragUsed ||
      dedup.duplicateLikely ||
      routingHints.contradicts_kb ||
      routingHints.chronic_backlog) &&
    isConfigured();
  if (needsLLM) {
    try {
      const duplicateContext = dedup.duplicateLikely
        ? `\nВНИМАНИЕ: Найдено ${dedup.similarCount} похожих кейсов в радиусе 200м.`
        : '';

      const kbBlock = buildKBPromptBlock({
        type: classification.type,
        severity: classification.severity,
        address: ctx.address || '',
        reporterRole: ctx.reporterRole || 'citizen',
        lat: ctx.lat,
        lng: ctx.lng,
      });

      const ragSection = ragUsed ? `\nДополнительный контекст из RAGFlow:\n${ragContext}` : '';
      const historyBlock = formatCaseHistoryForPrompt(caseHistory);
      const contradictionNote = routingHints.contradicts_kb
        ? `\n⚠️ Исторический исполнитель (${routingHints.empirical_dept}) отличается от норматива KB (${kbCtx.primaryDepartment}). Вырази позицию в reasoning.`
        : '';
      const backlogNote = routingHints.chronic_backlog
        ? `\n⚠️ Хронический backlog: эмпирический срок ${routingHints.empirical_hours?.toFixed(0)}ч превышает норматив ${kbCtx.slaHours}ч.`
        : '';

      const routePrompt = `/no_think
Ты маршрутизатор акимата Алматы. База знаний уже определила маршрут — уточни если есть основания.

ФОРМАТ: {"route":"government|business|shared","department":"отдел","sla":"срок","reasoning":"причина (1-2 предложения)"}

Тип: ${classification.type} (${TYPE_LABELS[classification.type]})
Серьёзность: ${classification.severity}
Кто подал: ${ctx.reporterRole}
Адрес: ${ctx.address || 'не указан'}
Описание: ${classification.ai_comment}${duplicateContext}
${kbBlock}${historyBlock}${ragSection}${contradictionNote}${backlogNote}`;

      const raw = await chatCompletion({
        system:
          'Ты — AI-маршрутизатор акимата Алматы. База знаний уже дала ответ. Уточни только если видишь явное основание. Отвечай ТОЛЬКО JSON.',
        user: routePrompt,
        onUsage: ctx.__onUsage,
        signal: ctx.__signal,
      });
      const parsed = extractJson(raw);
      if (parsed?.route) {
        aiRoute = normRoute(parsed.route, kbRoute);
        routeReasoning = parsed.reasoning || kbCtx.reasoning;
        if (parsed.department) classification.responsible_dept = parsed.department;
        if (parsed.sla) classification.estimated_fix_time = parsed.sla;
      }
    } catch (err) {
      console.warn('Route LLM failed:', err.message);
    }
  }

  const aiRuleAgreement = aiRoute === ruleRoute;

  s.end({
    output: {
      ai_route: aiRoute,
      kb_route: kbRoute,
      rule_route: ruleRoute,
      agreement: aiRuleAgreement,
      rag_used: ragUsed,
      district: kbCtx.district,
      street_category: kbCtx.streetCategory,
      kb_dept: kbCtx.primaryDepartment,
      kb_sla_hours: kbCtx.slaHours,
      history_count: caseHistory.count,
      empirical_hours: caseHistory.median_hours,
      empirical_dept: caseHistory.dept_mode,
      contradicts_kb: routingHints.contradicts_kb,
      chronic_backlog: routingHints.chronic_backlog,
    },
    metadata: { latency_ms: Date.now() - start, reasoning: routeReasoning },
  });

  return {
    route: aiRoute,
    ruleRoute,
    kbRoute,
    aiRuleAgreement,
    routeReasoning,
    ragUsed,
    kbCtx,
    caseHistory,
    routingHints,
  };
}

/* ------------------------------------------------------------------ */
/*  STEP 5  –  SCORE  weighted priority                                */
/* ------------------------------------------------------------------ */

function stepScore(ctx, classification, dedup, routing, span) {
  const s = span.span({ name: 'step_5_score' });
  const start = Date.now();

  // Категория улицы влияет на приоритет: магистраль (A) получает буст
  const streetCategoryBoost =
    routing.kbCtx?.streetCategory === 'A' ? 10 : routing.kbCtx?.streetCategory === 'B' ? 5 : 0;

  // Сезонный буст если тип совпадает с горячим сезоном
  const seasonalBoost = routing.kbCtx?.isSeasonallyHot ? 5 : 0;

  // Хронический backlog по истории: если медиана > 1.5×SLA — +5
  const backlogBoost = routing.routingHints?.chronic_backlog ? 5 : 0;

  const { score: baseScore, factors } = computePriorityScore({
    severityKey: classification.severity,
    imagePresent: ctx.imagePresent,
    hasAddress: Boolean(ctx.address),
    commentLength: (ctx.comment || '').length,
    typeExplicit: ctx.problemType && ctx.problemType !== 'other',
    aiRouteMatchesRule: routing.aiRuleAgreement,
    duplicateNearbyCount: dedup.similarCount,
    minutesSinceCreation: 0,
  });

  const score = Math.min(100, baseScore + streetCategoryBoost + seasonalBoost + backlogBoost);

  // Добавляем KB-факторы в объяснение
  if (streetCategoryBoost > 0) {
    factors.push({
      name: 'street_category',
      value: routing.kbCtx.streetCategory === 'A' ? 1.0 : 0.5,
      weight: streetCategoryBoost / 100,
      contribution: streetCategoryBoost / 100,
    });
  }
  if (seasonalBoost > 0) {
    factors.push({
      name: 'seasonal_hotspot',
      value: 1.0,
      weight: seasonalBoost / 100,
      contribution: seasonalBoost / 100,
    });
  }
  if (backlogBoost > 0) {
    factors.push({
      name: 'chronic_backlog',
      value: 1.0,
      weight: backlogBoost / 100,
      contribution: backlogBoost / 100,
    });
  }

  s.end({
    output: {
      score,
      factors,
      street_boost: streetCategoryBoost,
      seasonal_boost: seasonalBoost,
      backlog_boost: backlogBoost,
    },
    metadata: { latency_ms: Date.now() - start },
  });
  return { score, factors };
}

/* ------------------------------------------------------------------ */
/*  STEP 6  –  EXPLAIN  assemble full trace                            */
/* ------------------------------------------------------------------ */

function stepExplain(ctx, classification, dedup, routing, scoring) {
  // Calibrated confidence replaces the old checkmark-sum heuristic.
  const calibrated = computeCalibratedConfidence({ classification, routing, dedup, ctx });

  // Legacy checkmark list retained for backward-compat UIs that still show it.
  const legacyFactors = [
    { name: 'Фото приложено', present: ctx.imagePresent, weight: 25 },
    { name: 'Адрес указан', present: Boolean(ctx.address), weight: 15 },
    { name: 'Описание подробное', present: (ctx.comment || '').length > 30, weight: 15 },
    { name: 'Тип указан', present: ctx.problemType && ctx.problemType !== 'other', weight: 10 },
    { name: 'AI и правила совпадают', present: routing.aiRuleAgreement, weight: 20 },
    { name: 'Найдены похожие кейсы', present: dedup.similarCount > 0, weight: 15 },
  ];

  return {
    // New calibrated numbers
    confidence: calibrated,
    confidence_score: Math.round(calibrated.score * 100),
    confidence_label: CONFIDENCE_LABEL_LEGACY[calibrated.label] || 'medium',
    confidence_factors: legacyFactors,

    routing_reasoning: routing.routeReasoning,
    rule_route: routing.ruleRoute,
    ai_route: routing.route,
    ai_rule_agreement: routing.aiRuleAgreement,
    rag_used: routing.ragUsed || false,
    priority_factors: scoring.factors,
    duplicate_likely: dedup.duplicateLikely,
    similar_count: dedup.similarCount,
    ocr_text: ctx.ocrText || null,
  };
}

/* ================================================================== */
/*  MAIN PIPELINE  –  orchestrate all steps                            */
/* ================================================================== */

/**
 * Run the full AI triage pipeline.
 *
 * @param {object} input
 * @param {string}  input.address
 * @param {string}  input.comment
 * @param {string}  input.problemType
 * @param {string}  input.reporterRole
 * @param {string}  input.imageUrl
 * @param {boolean} input.imagePresent
 * @param {number}  [input.lat]
 * @param {number}  [input.lng]
 * @param {object}  [supabase]  optional supabase client for dedup queries
 * @returns {Promise<object>} full triage result with explainability
 */
export async function runTriagePipeline(
  input,
  supabase = null,
  onProgressOrOpts = null,
  maybeOpts = null,
) {
  // Backward-compatible signature: 3rd arg may be onProgress (legacy) or an
  // options object. New shape: runTriagePipeline(input, supabase, { onProgress, deadlineMs }).
  const opts =
    typeof onProgressOrOpts === 'function'
      ? { onProgress: onProgressOrOpts, ...(maybeOpts || {}) }
      : onProgressOrOpts || {};
  const onProgress = opts.onProgress || null;
  const deadlineMs = Number.isFinite(opts.deadlineMs) ? opts.deadlineMs : DEFAULT_DEADLINE_MS;
  const budget = deadlineMs > 0 ? new Budget(deadlineMs) : NO_BUDGET;
  // Optional AbortSignal — if the caller (e.g. SSE stream) gets a client
  // disconnect, we bail between steps instead of finishing the pipeline
  // and writing the result to a closed connection.
  const signal = opts.signal || null;
  const checkAborted = () => {
    if (signal?.aborted) {
      const err = new Error('pipeline aborted by caller');
      err.aborted = true;
      throw err;
    }
  };

  // Per-pipeline LLM usage accumulator. Each upstream call appends one
  // entry; we sum totals at the end and persist for cost analytics.
  const llmCalls = [];
  const onUsage = (info) => {
    if (!info) return;
    llmCalls.push({
      provider: info.provider || 'unknown',
      model: info.model || null,
      prompt_tokens: info.usage?.prompt_tokens ?? 0,
      completion_tokens: info.usage?.completion_tokens ?? 0,
      total_tokens: info.usage?.total_tokens ?? 0,
      fallback_used: !!info.fallback_used,
    });
  };

  const pipelineStart = Date.now();
  const { trace, flush } = await createTrace('cityeye_triage_pipeline', {
    reporter_role: input.reporterRole,
    problem_type: input.problemType,
    has_image: input.imagePresent,
  });

  const pipelineTrace = [];
  const emitProgress = (payload) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress(payload);
    } catch {
      // Ignore observer failures — pipeline must still finish.
    }
  };

  try {
    // Step 0: Input + OCR
    const t0 = Date.now();
    emitProgress({ step: 'input_ocr', state: 'step_started' });
    const enrichedCtx = await stepInput(input, trace);
    // Side-channel for nested LLM calls — see onUsage comment above.
    enrichedCtx.__onUsage = onUsage;
    enrichedCtx.__signal = signal;
    const step0 = {
      step: 'input_ocr',
      latency_ms: Date.now() - t0,
      result: enrichedCtx.ocrText ? 'ocr_extracted' : 'no_ocr',
    };
    pipelineTrace.push(step0);
    emitProgress({ ...step0, state: 'step_completed' });

    // Step 1 + 2: Classify & Embed IN PARALLEL (they are independent)
    const t12 = Date.now();
    emitProgress({ step: 'classify', state: 'step_started', meta: { branch: 'parallel' } });
    emitProgress({ step: 'embed', state: 'step_started', meta: { branch: 'parallel' } });

    const classifyPromise = stepClassify(enrichedCtx, supabase, trace, onUsage, signal)
      .then((classification) => {
        const event = {
          step: 'classify',
          latency_ms: Date.now() - t12,
          model: classification.classifier_source || 'qwen3',
          result: `${classification.type}/${classification.severity}`,
          source: classification.classifier_source,
        };
        pipelineTrace.push(event);
        emitProgress({ ...event, state: 'step_completed', meta: { branch: 'parallel' } });
        return classification;
      })
      .catch((error) => {
        emitProgress({
          step: 'classify',
          state: 'step_failed',
          error: error.message,
          meta: { branch: 'parallel' },
        });
        throw error;
      });

    const embedPromise = stepEmbed(enrichedCtx, trace)
      .then(({ embedding }) => {
        const event = {
          step: 'embed',
          latency_ms: Date.now() - t12,
          vector_dim: embedding.length,
          result: `${embedding.length}d vector`,
        };
        pipelineTrace.push(event);
        emitProgress({ ...event, state: 'step_completed', meta: { branch: 'parallel' } });
        return { embedding };
      })
      .catch((error) => {
        emitProgress({
          step: 'embed',
          state: 'step_failed',
          error: error.message,
          meta: { branch: 'parallel' },
        });
        throw error;
      });

    const [classification, { embedding }] = await Promise.all([classifyPromise, embedPromise]);
    checkAborted();

    // Step 3: Dedup — optional. Skip if we're already running out of budget.
    let dedup;
    if (budget.exceededBy(STEP_MARGIN_MS.dedup)) {
      budget.skip('dedup', 'budget_exceeded');
      dedup = { duplicateLikely: false, similarCount: 0, similarReports: [], topSimilarity: 0 };
      const step3 = { step: 'dedup', latency_ms: 0, result: 'skipped:budget' };
      pipelineTrace.push(step3);
      emitProgress({ ...step3, state: 'step_skipped' });
    } else {
      const t3 = Date.now();
      emitProgress({ step: 'dedup', state: 'step_started' });
      dedup = await stepDedup(enrichedCtx, classification, embedding, supabase, trace);
      const step3 = {
        step: 'dedup',
        latency_ms: Date.now() - t3,
        result: `${dedup.similarCount} similar`,
      };
      pipelineTrace.push(step3);
      emitProgress({ ...step3, state: 'step_completed' });
    }

    checkAborted();
    // Step 4: Route — mandatory, but case_history & RAG inside it are
    // gated by the budget via routing's own checks.
    const t4 = Date.now();
    emitProgress({ step: 'route', state: 'step_started' });
    const routing = await stepRoute(
      enrichedCtx,
      classification,
      dedup,
      embedding,
      supabase,
      trace,
      budget,
    );
    const step4 = {
      step: 'route',
      latency_ms: Date.now() - t4,
      result: routing.route,
      agreement: routing.aiRuleAgreement,
      rag: routing.ragUsed ? 'RAGFlow KB' : 'rules',
    };
    pipelineTrace.push(step4);
    emitProgress({ ...step4, state: 'step_completed' });

    checkAborted();
    // Step 5: Score
    const t5 = Date.now();
    emitProgress({ step: 'score', state: 'step_started' });
    const scoring = stepScore(enrichedCtx, classification, dedup, routing, trace);
    const step5 = { step: 'score', latency_ms: Date.now() - t5, result: scoring.score };
    pipelineTrace.push(step5);
    emitProgress({ ...step5, state: 'step_completed' });

    // Step 6: Explain
    emitProgress({ step: 'explain', state: 'step_started' });
    const explainability = stepExplain(enrichedCtx, classification, dedup, routing, scoring);
    const step6 = { step: 'explain', result: `confidence=${explainability.confidence_score}%` };
    pipelineTrace.push(step6);
    emitProgress({ ...step6, state: 'step_completed' });

    const totalLatency = Date.now() - pipelineStart;
    const totalEvent = { step: 'total', latency_ms: totalLatency };
    pipelineTrace.push(totalEvent);
    emitProgress({ ...totalEvent, state: 'pipeline_completed' });

    trace.update({
      output: { score: scoring.score, route: routing.route, severity: classification.severity },
    });

    const result = {
      // Core triage fields (backward-compatible with old single-call format)
      detected_issue_title: classification.detected_issue_title,
      type: classification.type,
      severity:
        classification.severity === 'critical'
          ? 'КРИТИЧНО'
          : classification.severity === 'high'
            ? 'ВЫСОКО'
            : classification.severity === 'low'
              ? 'НИЗКО'
              : 'СРЕДНЕ',
      priority_score: scoring.score,
      ai_comment: classification.ai_comment,
      recommended_action: classification.recommended_action,
      estimated_fix_time: classification.estimated_fix_time,
      responsible_dept: classification.responsible_dept,
      risk_for: classification.risk_for,
      duplicate_likely: dedup.duplicateLikely,
      suggested_responsible_role: routing.route,
      confidence_label: explainability.confidence_label,
      // New calibrated confidence (replaces old heuristic)
      confidence: explainability.confidence,
      needs_clarification: explainability.confidence.needs_clarification,
      clarification_prompt: explainability.confidence.clarification_prompt,
      classifier_source: classification.classifier_source || 'zero_shot_llm',
      classifier_meta: classification.classifier_meta || null,

      // NEW: explainability payload for frontend
      explainability: {
        confidence_score: explainability.confidence_score,
        confidence_factors: explainability.confidence_factors,
        priority_factors: explainability.priority_factors,
        routing_reasoning: explainability.routing_reasoning,
        rule_route: explainability.rule_route,
        ai_route: explainability.ai_route,
        ai_rule_agreement: explainability.ai_rule_agreement,
        rag_used: explainability.rag_used,
        similar_count: explainability.similar_count,
        ocr_text: explainability.ocr_text,
      },

      // Case-based reasoning: эмпирическая память по закрытым кейсам
      case_history:
        routing.caseHistory && routing.caseHistory.count > 0
          ? {
              count: routing.caseHistory.count,
              median_hours: routing.caseHistory.median_hours,
              p75_hours: routing.caseHistory.p75_hours,
              top_similarity: routing.caseHistory.top_similarity,
              empirical_dept: routing.caseHistory.dept_mode,
              dept_agreement: routing.caseHistory.dept_agreement,
              empirical_org: routing.caseHistory.org_mode,
              org_agreement: routing.caseHistory.org_agreement,
              examples: routing.caseHistory.examples,
              contradicts_kb: routing.routingHints.contradicts_kb,
              chronic_backlog: routing.routingHints.chronic_backlog,
            }
          : null,

      // Almaty KB: точные данные из базы знаний города
      almaty_context: routing.kbCtx
        ? {
            district: routing.kbCtx.district,
            district_akim: routing.kbCtx.districtAkim,
            district_phone: routing.kbCtx.districtPhone,
            street_category: routing.kbCtx.streetCategory,
            street_category_label: routing.kbCtx.streetCategoryLabel,
            primary_department: routing.kbCtx.primaryDepartment,
            primary_department_phone: routing.kbCtx.primaryDepartmentPhone,
            sla_hours: routing.kbCtx.slaHours,
            seasonal_context: routing.kbCtx.seasonalContext,
            is_seasonally_hot: routing.kbCtx.isSeasonallyHot,
          }
        : null,

      // NEW: pipeline trace for transparency
      ai_pipeline_trace: pipelineTrace,
      pipeline_latency_ms: totalLatency,
      pipeline_budget: budget.snapshot(),
      ai_usage: aggregateUsage(llmCalls),
    };

    await flush();
    return result;
  } catch (err) {
    emitProgress({
      step: 'pipeline',
      state: 'step_failed',
      error: err.message,
    });
    trace.update({ output: { error: err.message } });
    await flush();
    throw err;
  }
}
