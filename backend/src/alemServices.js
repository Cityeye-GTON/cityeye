/**
 * Alem Platform service wrappers.
 *
 * Each Alem service has its OWN API key:
 *   - Qwen 3       ALEM_API_KEY          → /v1/chat/completions
 *   - Deepseek OCR ALEM_OCR_API_KEY      → /v1/chat/completions  (vision)
 *   - Embedder     ALEM_EMBEDDER_API_KEY  → /v1/embeddings
 *   - Reranker     ALEM_RERANKER_API_KEY  → /v1/rerank
 *   - STT Kazakh   ALEM_STT_API_KEY       → /v1/audio/transcriptions
 */

/* ------------------------------------------------------------------ */
/*  ENV / defaults                                                     */
/* ------------------------------------------------------------------ */

const ALEM_BASE = 'https://llm.alem.ai/v1';

// Per-service API keys
const KEY_LLM = () => process.env.ALEM_API_KEY || '';
const KEY_OCR = () => process.env.ALEM_OCR_API_KEY || '';
const KEY_EMBEDDER = () => process.env.ALEM_EMBEDDER_API_KEY || '';
const KEY_RERANKER = () => process.env.ALEM_RERANKER_API_KEY || '';
const KEY_STT = () => process.env.ALEM_STT_API_KEY || '';

// Model names (confirmed from Alem docs)
const MODEL_LLM = () => process.env.ALEM_MODEL || 'qwen3';
const MODEL_OCR = () => process.env.ALEM_OCR_MODEL || 'deepseek-ocr';
const MODEL_EMBEDDER = () => process.env.ALEM_EMBEDDER_MODEL || 'text-1024';
const MODEL_RERANKER = () => process.env.ALEM_RERANKER_MODEL || 'reranker';
const MODEL_STT = () => process.env.ALEM_STT_MODEL || 'speech-to-text-kk';

const PHOTO_CHECK_MAX_TOKENS = 1500;
const PHOTO_CHECK_TIMEOUT_MS = 30000;
const CHAT_MAX_TOKENS = 3000;
const CHAT_MAX_TOKENS_RETRY = 6000;

const TIMEOUT_MS = () => Number(process.env.ALEM_TIMEOUT_MS) || 20000;
const MAX_RETRIES = () => Number(process.env.ALEM_MAX_RETRIES) || 1;

// Anthropic fallback for chat completions
const KEY_ANTHROPIC = () => process.env.ANTHROPIC_API_KEY || '';
const MODEL_ANTHROPIC = () => process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest';

/* ------------------------------------------------------------------ */
/*  Low-level transport — delegates retry/breaker to llmClient         */
/* ------------------------------------------------------------------ */

import {
  transportJson,
  transportFetch,
  readChatContent,
  LLMTransportError,
  breakerSnapshot,
} from './llmClient.js';

export { LLMTransportError, breakerSnapshot };

function assertKey(key, label) {
  if (!key) {
    throw new LLMTransportError(`${label}: API key not configured`, { kind: 'client' });
  }
}

/**
 * Anthropic Messages API as fallback for chat completions. Returns the
 * assistant text or `null` when no fallback key is configured. Uses the
 * same retry+breaker transport as Alem so a flaky Anthropic doesn't cause
 * silent stalls.
 */
async function anthropicFallbackDetailed({ system, user, maxTokens = 3000, signal = null }) {
  const apiKey = KEY_ANTHROPIC();
  if (!apiKey) return null;

  const data = await transportJson({
    url: 'https://api.anthropic.com/v1/messages',
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL_ANTHROPIC(),
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: [{ role: 'user', content: user }],
      }),
    },
    breaker: 'anthropic.messages',
    timeoutMs: TIMEOUT_MS(),
    maxRetries: MAX_RETRIES(),
    signal,
  });

  const text =
    data?.content
      ?.filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n') || '';
  return {
    text,
    provider: 'anthropic',
    model: data?.model || MODEL_ANTHROPIC(),
    usage: pickUsage(data?.usage),
  };
}

/**
 * Generic JSON POST to Alem with retry, jittered backoff, breaker.
 */
async function alemFetch(path, apiKey, body, timeoutMs, breaker, signal = null) {
  assertKey(apiKey, `alem${path}`);
  return transportJson({
    url: `${ALEM_BASE}${path}`,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    breaker: breaker || `alem${path}`,
    timeoutMs: timeoutMs ?? TIMEOUT_MS(),
    maxRetries: MAX_RETRIES(),
    signal,
  });
}

/**
 * Multipart form POST (for STT). FormData can't be replayed, so this uses
 * transportFetch with maxRetries=0 — STT is safer to fail fast than to
 * upload audio twice.
 */
async function alemFetchForm(path, apiKey, formData, timeoutMs, breaker) {
  assertKey(apiKey, `alem${path}`);
  const res = await transportFetch({
    url: `${ALEM_BASE}${path}`,
    init: {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
    },
    breaker: breaker || `alem${path}`,
    timeoutMs: timeoutMs ?? TIMEOUT_MS(),
    maxRetries: 0,
  });
  return res.json();
}

/* ------------------------------------------------------------------ */
/*  1. CHAT  –  Qwen 3                                                 */
/* ------------------------------------------------------------------ */

/**
 * Send a chat-completion request to Qwen 3 with retry + Anthropic fallback.
 *
 * Backwards compatible: returns a string. If `onUsage` is supplied it gets
 * called once per actual upstream invocation with token + provider info.
 * Use `chatCompletionDetailed` if you want the same payload as a return
 * value instead of a side-channel.
 *
 * @param {{ system?: string, user: string, model?: string, onUsage?: function }} opts
 * @returns {Promise<string>}
 */
export async function chatCompletion({ system, user, model, onUsage, signal }) {
  const detailed = await chatCompletionDetailed({ system, user, model, signal });
  if (onUsage) {
    try {
      onUsage(detailed);
    } catch {
      /* observer must not break the call */
    }
  }
  return detailed.text;
}

/**
 * Same as `chatCompletion` but returns `{ text, provider, model, usage,
 * fallback_used }`. `usage` follows the OpenAI-shaped fields so callers
 * can sum across providers.
 */
export async function chatCompletionDetailed({ system, user, model, signal = null }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: user });

  const requestAlem = (maxTokens) =>
    alemFetch(
      '/chat/completions',
      KEY_LLM(),
      {
        model: model || MODEL_LLM(),
        messages,
        max_tokens: maxTokens,
        temperature: 0.2,
        enable_thinking: false,
      },
      undefined,
      'alem.chat',
      signal,
    );

  try {
    let data = await requestAlem(CHAT_MAX_TOKENS);
    let { text, finishReason, truncated } = readChatContent(data);

    // Reasoning ate the budget: one more try with room left for the answer.
    if (truncated) {
      data = await requestAlem(CHAT_MAX_TOKENS_RETRY);
      ({ text, finishReason } = readChatContent(data));
    }

    if (!text) {
      throw new LLMTransportError(`alem.chat: empty content (finish_reason=${finishReason})`, {
        kind: 'server',
      });
    }

    return {
      text,
      provider: 'alem',
      model: data?.model || model || MODEL_LLM(),
      usage: pickUsage(data?.usage),
      fallback_used: false,
    };
  } catch (alemError) {
    const kind = alemError?.kind;
    if (kind === 'client') throw alemError;
    console.warn(`[alem.chat] failed (${kind}): ${alemError.message} — trying Anthropic fallback`);
  }

  const fallback = await anthropicFallbackDetailed({ system, user, signal });
  if (fallback) return { ...fallback, fallback_used: true };

  throw new LLMTransportError('All LLM providers failed (Alem + Anthropic)', { kind: 'server' });
}

function pickUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    prompt_tokens: Number(raw.prompt_tokens ?? raw.input_tokens ?? 0) || 0,
    completion_tokens: Number(raw.completion_tokens ?? raw.output_tokens ?? 0) || 0,
    total_tokens:
      Number(raw.total_tokens ?? (raw.prompt_tokens ?? 0) + (raw.completion_tokens ?? 0)) || 0,
  };
}

/* ------------------------------------------------------------------ */
/*  2. EMBEDDER  –  text → vector  (model: text-1024)                  */
/* ------------------------------------------------------------------ */

/* In-memory LRU embedding cache — avoids re-vectorising identical text */
const EMBED_CACHE_MAX = 200;
const EMBED_CACHE_TTL = 10 * 60 * 1000; // 10 min
const _embedCache = new Map();

function _embedCacheKey(text) {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 500);
}

function _getFromEmbedCache(text) {
  const key = _embedCacheKey(text);
  const entry = _embedCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.exp) {
    _embedCache.delete(key);
    return null;
  }
  return entry.vec;
}

function _setEmbedCache(text, vec) {
  const key = _embedCacheKey(text);
  _embedCache.set(key, { vec, exp: Date.now() + EMBED_CACHE_TTL });
  // LRU eviction
  while (_embedCache.size > EMBED_CACHE_MAX) {
    const oldest = _embedCache.keys().next().value;
    if (oldest) _embedCache.delete(oldest);
  }
}

/* In-flight dedup: if two parallel callers ask for the same text we share
 * one upstream call. Map<embedKey, Promise<vec>>. Cleared on completion. */
const _embedInflight = new Map();

async function dedupedEmbeddingFetch(texts) {
  const inflightKeys = texts.map(_embedCacheKey);
  const need = []; // unique keys not currently in flight
  const needTexts = []; // matching original text for each `need` entry
  const seen = new Set();

  for (let i = 0; i < texts.length; i++) {
    const k = inflightKeys[i];
    if (_embedInflight.has(k) || seen.has(k)) continue;
    seen.add(k);
    need.push(k);
    needTexts.push(texts[i]);
  }

  if (needTexts.length > 0) {
    const batchPromise = (async () => {
      const data = await alemFetch(
        '/embeddings',
        KEY_EMBEDDER(),
        {
          model: MODEL_EMBEDDER(),
          input: needTexts,
        },
        undefined,
        'alem.embeddings',
      );
      return (data?.data || []).map((d) => d.embedding || []);
    })();

    // Each unique key gets a slice of the same batch promise.
    need.forEach((k, idx) => {
      const promise = batchPromise.then((vecs) => vecs[idx] || []);
      promise.finally(() => _embedInflight.delete(k));
      _embedInflight.set(k, promise);
    });
  }

  // Resolve every requested text via its in-flight promise.
  return Promise.all(inflightKeys.map((k) => _embedInflight.get(k) ?? Promise.resolve([])));
}

/**
 * Get embedding vector(s) for one or more texts.
 * Uses in-memory LRU cache + in-flight dedup to avoid redundant API calls.
 * @param {string|string[]} input
 * @returns {Promise<number[][]>} array of float vectors
 */
export async function getEmbeddings(input) {
  const texts = Array.isArray(input) ? input : [input];

  // Check cache for each text
  const results = new Array(texts.length);
  const uncachedIndices = [];
  const uncachedTexts = [];

  for (let i = 0; i < texts.length; i++) {
    const cached = _getFromEmbedCache(texts[i]);
    if (cached) {
      results[i] = cached;
    } else {
      uncachedIndices.push(i);
      uncachedTexts.push(texts[i]);
    }
  }

  // Fetch uncached embeddings in one batch — dedupe in-flight identical
  // requests so two parallel callers share the same upstream call.
  if (uncachedTexts.length > 0) {
    const newVecs = await dedupedEmbeddingFetch(uncachedTexts);
    for (let j = 0; j < uncachedIndices.length; j++) {
      const vec = newVecs[j] || [];
      results[uncachedIndices[j]] = vec;
      _setEmbedCache(uncachedTexts[j], vec);
    }
  }

  // Fill any remaining gaps
  for (let i = 0; i < results.length; i++) {
    if (!results[i]) results[i] = [];
  }

  return results;
}

/** Single text → single vector shorthand (uses cache). */
export async function getEmbedding(text) {
  const [vec] = await getEmbeddings(text);
  return vec || [];
}

/* ------------------------------------------------------------------ */
/*  3. RERANKER  –  re-score candidates against a query                */
/* ------------------------------------------------------------------ */

/**
 * @param {{ query: string, documents: string[], topN?: number }} opts
 * @returns {Promise<Array<{ index: number, relevance_score: number }>>}
 */
export async function rerank({ query, documents, topN }) {
  const data = await alemFetch(
    '/rerank',
    KEY_RERANKER(),
    {
      model: MODEL_RERANKER(),
      query,
      documents,
      top_n: topN ?? documents.length,
    },
    undefined,
    'alem.rerank',
  );
  return data?.results || [];
}

/* ------------------------------------------------------------------ */
/*  4. DEEPSEEK OCR  –  extract text from image                        */
/* ------------------------------------------------------------------ */

/**
 * Run OCR + vision classification on an image URL.
 * Uses deepseek-ocr vision model with its own API key.
 * Returns both text description and classified problem type.
 *
 * @param {string} imageUrl  public URL
 * @returns {Promise<{ text: string, vision_type: string|null, vision_severity: string|null, vision_description: string }>}
 */
export async function ocrImage(imageUrl) {
  if (!imageUrl)
    return { text: '', vision_type: null, vision_severity: null, vision_description: '' };

  const data = await alemFetch(
    '/chat/completions',
    KEY_OCR(),
    {
      model: MODEL_OCR(),
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: imageUrl },
            },
            {
              type: 'text',
              text: `/no_think
Ты анализируешь фото городской проблемы в Алматы. Верни ТОЛЬКО JSON:

{"description":"что видишь на фото (2-3 предложения, на русском)","text_on_signs":"текст на табличках/вывесках если есть","problem_type":"road|lighting|waste|greenery|utilities|parking|vandal|other|none","severity_hint":"critical|high|medium|low|unknown","damage_visible":true/false}

problem_type:
- road = яма, трещина, разрушенный асфальт, повреждённый бордюр
- lighting = сломанный/негорящий фонарь, оголённые провода на столбе
- waste = мусор, свалка, переполненный контейнер
- greenery = сломанное дерево, заросли, повреждённый газон
- utilities = прорыв трубы, люк без крышки, затопление
- parking = неправильная парковка, заблокированный проезд
- vandal = граффити, разбитая скамейка, сломанная инфраструктура
- other = не подходит ни к одному типу
- none = на фото нет видимой городской проблемы

severity_hint:
- critical = опасно для жизни/здоровья прямо сейчас
- high = серьёзное повреждение, нужна быстрая реакция
- medium = заметная проблема, но не срочная
- low = косметический дефект
- unknown = невозможно определить`,
            },
          ],
        },
      ],
      max_tokens: 600,
    },
    undefined,
    'alem.ocr',
  );

  const raw = data?.choices?.[0]?.message?.content || '';

  // Try to parse structured response
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const validTypes = [
        'road',
        'lighting',
        'waste',
        'greenery',
        'utilities',
        'parking',
        'vandal',
        'other',
      ];
      const validSeverities = ['critical', 'high', 'medium', 'low'];
      return {
        text: [parsed.description, parsed.text_on_signs].filter(Boolean).join(' | '),
        vision_type: validTypes.includes(parsed.problem_type) ? parsed.problem_type : null,
        vision_severity: validSeverities.includes(parsed.severity_hint)
          ? parsed.severity_hint
          : null,
        vision_description: parsed.description || '',
      };
    } catch {
      /* fall through to plain text */
    }
  }

  // Fallback: treat entire response as plain description
  return { text: raw, vision_type: null, vision_severity: null, vision_description: raw };
}

/* ------------------------------------------------------------------ */
/*  5. SPEECH-TO-TEXT  –  audio → text  (Kazakh)                       */
/* ------------------------------------------------------------------ */

/**
 * Transcribe audio buffer to text (Kazakh / Russian).
 * @param {Buffer} audioBuffer  raw audio bytes (webm, wav, mp3, ogg)
 * @param {string} [filename]   original filename for mime detection
 * @returns {Promise<string>} transcribed text
 */
export async function speechToText(audioBuffer, filename = 'audio.webm', { timeoutMs } = {}) {
  const form = new FormData();
  form.append('file', new Blob([audioBuffer]), filename);
  form.append('model', MODEL_STT());

  return alemFetchForm('/audio/transcriptions', KEY_STT(), form, timeoutMs, 'alem.stt').then(
    (d) => d?.text || '',
  );
}

/* ------------------------------------------------------------------ */
/*  6. SCORE API  –  composite scoring                                 */
/* ------------------------------------------------------------------ */

/**
 * Compute a weighted priority score.
 *
 * Factors & weights for urban-issue triage:
 *   severity      0.35
 *   data_quality  0.25
 *   ai_agreement  0.15
 *   recency       0.10
 *   geo_signal    0.15
 */
export function computePriorityScore({
  severityKey = 'medium',
  imagePresent = false,
  hasAddress = false,
  commentLength = 0,
  typeExplicit = false,
  aiRouteMatchesRule = false,
  duplicateNearbyCount = 0,
  minutesSinceCreation = 0,
}) {
  const SEVERITY_BASE = { critical: 1.0, high: 0.8, medium: 0.5, low: 0.2 };

  const factors = [
    {
      name: 'severity',
      value: SEVERITY_BASE[severityKey] ?? 0.5,
      weight: 0.35,
    },
    {
      name: 'data_quality',
      value: [
        imagePresent ? 0.35 : 0,
        hasAddress ? 0.25 : 0,
        commentLength > 30 ? 0.25 : commentLength > 10 ? 0.1 : 0,
        typeExplicit ? 0.15 : 0,
      ].reduce((a, b) => a + b, 0),
      weight: 0.25,
    },
    {
      name: 'ai_rule_agreement',
      value: aiRouteMatchesRule ? 1.0 : 0.3,
      weight: 0.15,
    },
    {
      name: 'recency',
      value: minutesSinceCreation < 60 ? 1.0 : minutesSinceCreation < 360 ? 0.6 : 0.3,
      weight: 0.1,
    },
    {
      name: 'geo_signal',
      value: duplicateNearbyCount > 2 ? 1.0 : duplicateNearbyCount > 0 ? 0.6 : 0.1,
      weight: 0.15,
    },
  ];

  factors.forEach((f) => {
    f.contribution = +(f.value * f.weight).toFixed(4);
  });
  const raw = factors.reduce((sum, f) => sum + f.contribution, 0);
  const score = Math.round(Math.min(100, Math.max(0, raw * 100)));

  return { score, factors };
}

/* ------------------------------------------------------------------ */
/*  7. VERIFY  –  compare before/after photos via vision model         */
/* ------------------------------------------------------------------ */

/**
 * AI-verify completion: compare "before" and "after" photos.
 * Uses deepseek-ocr (vision) to determine if the issue was actually fixed.
 *
 * @param {string} beforeUrl  public URL of the original problem photo
 * @param {string} afterUrl   public URL of the completion photo
 * @param {{ type?: string, description?: string }} context
 * @returns {Promise<{ verdict: string, confidence: number, reasoning: string, changes_detected: string }>}
 */
export async function verifyCompletion(beforeUrl, afterUrl, context = {}) {
  if (!beforeUrl || !afterUrl) {
    return {
      verdict: 'NO_PHOTOS',
      confidence: 0,
      reasoning: 'Нет фото для сравнения',
      changes_detected: '',
    };
  }

  const data = await alemFetch(
    '/chat/completions',
    KEY_OCR(),
    {
      model: MODEL_OCR(),
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: beforeUrl } },
            { type: 'image_url', image_url: { url: afterUrl } },
            {
              type: 'text',
              text: `/no_think
Ты сравниваешь два фото городского объекта. Твой ответ только подсказка для сотрудника.
Первое фото — проблема (ДО ремонта). Второе фото — результат (ПОСЛЕ ремонта).
${context.type ? `Тип проблемы: ${context.type}.` : ''}
${context.description ? `Описание: ${context.description}` : ''}

Верни ТОЛЬКО JSON:
{"verdict":"VERIFIED|SUSPICIOUS|NOT_FIXED","confidence":0-100,"reasoning":"объяснение в 1-2 предложения","changes_detected":"что конкретно изменилось между фото"}

КРИТЕРИИ ВЕРДИКТА:
- VERIFIED (confidence 70-100): проблема явно устранена — яма заасфальтирована, мусор убран, фонарь горит, труба починена. Видно чёткое различие между ДО и ПОСЛЕ.
- SUSPICIOUS (confidence 30-69): неясно — ракурс другой, фото размытое, частичный ремонт, или фото вообще не того места. Нужна ручная проверка.
- NOT_FIXED (confidence 70-100): проблема осталась — на фото ПОСЛЕ видна та же яма, тот же мусор, фонарь не горит. Фото ДО и ПОСЛЕ практически идентичны.

ПРИМЕРЫ:
- ДО: яма на дороге. ПОСЛЕ: ровный асфальт на том же месте → {"verdict":"VERIFIED","confidence":92,"reasoning":"Яма заасфальтирована, покрытие ровное.","changes_detected":"Асфальт восстановлен, поверхность выровнена"}
- ДО: куча мусора у дома. ПОСЛЕ: тот же мусор на месте → {"verdict":"NOT_FIXED","confidence":88,"reasoning":"Мусор не убран, фото идентичны.","changes_detected":"Изменений не обнаружено"}
- ДО: сломанный фонарь. ПОСЛЕ: фото другого фонаря днём → {"verdict":"SUSPICIOUS","confidence":35,"reasoning":"Невозможно определить — фото сделано днём, другой ракурс.","changes_detected":"Ракурс не совпадает, проверить ночью"}

ТЕПЕРЬ СРАВНИ ДВА ФОТО:`,
            },
          ],
        },
      ],
      max_tokens: 300,
    },
    30000,
    'alem.verify',
  );

  const raw = data?.choices?.[0]?.message?.content || '';
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) {
    return {
      verdict: 'SUSPICIOUS',
      confidence: 30,
      reasoning: 'Фото не удалось сравнить, нужна ручная проверка',
      changes_detected: raw.slice(0, 200),
    };
  }

  try {
    const parsed = JSON.parse(match[0]);
    const validVerdicts = ['VERIFIED', 'SUSPICIOUS', 'NOT_FIXED'];
    return {
      verdict: validVerdicts.includes(parsed.verdict) ? parsed.verdict : 'SUSPICIOUS',
      confidence: Math.max(0, Math.min(100, Number(parsed.confidence) || 50)),
      reasoning: String(parsed.reasoning || '').slice(0, 300),
      changes_detected: String(parsed.changes_detected || '').slice(0, 300),
    };
  } catch {
    return {
      verdict: 'SUSPICIOUS',
      confidence: 30,
      reasoning: 'Фото не удалось сравнить, нужна ручная проверка',
      changes_detected: '',
    };
  }
}

/**
 * Compare "before" and "after" photos of a waste site, given as one image with
 * both side by side. Returns the parsed answer, or null if there isn't one.
 * Only a hint: the caller decides what to do with it.
 */
export async function comparePhotoComposite(dataUrl) {
  const data = await alemFetch(
    '/chat/completions',
    KEY_LLM(),
    {
      model: MODEL_LLM(),
      temperature: 0,
      max_tokens: PHOTO_CHECK_MAX_TOKENS,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl } },
            {
              type: 'text',
              text: 'На изображении два фото контейнерной площадки рядом: слева ДО вывоза, справа ПОСЛЕ. Это одно и то же место? Мусор убран на правом фото? Ответь только JSON: {"same_place":true|false,"cleaned":true|false,"confidence":0-100,"reasoning":"кратко, одно предложение"}',
            },
          ],
        },
      ],
    },
    PHOTO_CHECK_TIMEOUT_MS,
    'alem.photo_check',
  );

  const { text } = readChatContent(data);
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Health checks                                                      */
/* ------------------------------------------------------------------ */

export function isConfigured() {
  return Boolean(KEY_LLM()) || Boolean(KEY_ANTHROPIC());
}
export function isOcrConfigured() {
  return Boolean(KEY_OCR());
}
export function isSttConfigured() {
  return Boolean(KEY_STT());
}
export function hasFallback() {
  return Boolean(KEY_ANTHROPIC());
}
