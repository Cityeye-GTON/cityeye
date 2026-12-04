import { supabase } from './supabase';
import { readDemoUser } from './demoAuth';

const BASE = '/api';

async function parseApiResponse(res) {
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const error = new Error(err.error || `HTTP ${res.status}`);
    // Lets a screen tell "no access" (401/403) from a lost connection.
    error.status = res.status;
    throw error;
  }

  return res.json();
}

function normalizeArrayParam(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function buildQueryString(params = {}) {
  const search = new URLSearchParams();

  const appendMaybeCsv = (key, value) => {
    const values = normalizeArrayParam(value);
    if (values.length > 0) search.set(key, values.join(','));
  };

  appendMaybeCsv('status', params.status);
  appendMaybeCsv('severity', params.severity);
  appendMaybeCsv('responsible_role', params.responsible_role);

  if (typeof params.view === 'string' && params.view.trim()) {
    search.set('view', params.view.trim());
  }
  if (typeof params.shared_case === 'boolean') {
    search.set('shared_case', String(params.shared_case));
  }
  if (typeof params.search === 'string' && params.search.trim()) {
    search.set('search', params.search.trim());
  }
  if (Number.isFinite(params.limit)) {
    search.set('limit', String(params.limit));
  }
  if (Number.isFinite(params.offset)) {
    search.set('offset', String(params.offset));
  }

  const query = search.toString();
  return query ? `?${query}` : '';
}

function normalizePagePayload(payload, fallbackLimit = 120, fallbackOffset = 0) {
  if (Array.isArray(payload)) {
    return {
      items: payload,
      total: payload.length,
      limit: fallbackLimit,
      offset: fallbackOffset,
      has_more: false,
      source: 'supabase',
    };
  }

  return {
    items: Array.isArray(payload?.items) ? payload.items : [],
    total: Number.isFinite(payload?.total)
      ? payload.total
      : Array.isArray(payload?.items)
        ? payload.items.length
        : 0,
    limit: Number.isFinite(payload?.limit) ? payload.limit : fallbackLimit,
    offset: Number.isFinite(payload?.offset) ? payload.offset : fallbackOffset,
    has_more: Boolean(payload?.has_more),
    source: typeof payload?.source === 'string' ? payload.source : 'supabase',
  };
}

async function buildAuthHeaders(extraHeaders = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const demoUser = readDemoUser();

  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(!token && demoUser?.email ? { 'x-cityeye-demo-user': demoUser.email } : {}),
    ...extraHeaders,
  };
}

export async function analyzeImage(payload) {
  const res = await fetch(`${BASE}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

function parseSseBlock(block) {
  const lines = block.split('\n').map((line) => line.trimEnd());
  let event = 'message';
  const dataLines = [];

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return null;

  try {
    return { event, data: JSON.parse(dataLines.join('\n')) };
  } catch {
    return null;
  }
}

export async function analyzeImageStream(payload, { signal, onEvent } = {}) {
  // Server emits `: ping` heartbeat every 10s. If we see nothing — not even
  // bytes — for STALL_MS, the proxy/load-balancer probably dropped us
  // silently. Abort so the caller can fall back to /api/analyze.
  const STALL_MS = 30_000;

  const internalCtrl = new AbortController();
  let onParentAbort = null;
  if (signal) {
    if (signal.aborted) internalCtrl.abort(signal.reason);
    else {
      onParentAbort = () => internalCtrl.abort(signal.reason);
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  let stallTimer = null;
  let stalled = false;
  const armStallTimer = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      internalCtrl.abort();
    }, STALL_MS);
  };

  try {
    const res = await fetch(`${BASE}/analyze/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal: internalCtrl.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      throw new Error('STREAM_UNAVAILABLE');
    }

    armStallTimer();
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult = null;

    try {
      while (true) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch (readErr) {
          if (stalled) throw new Error('STREAM_STALLED');
          if (signal?.aborted) throw readErr;
          // Underlying connection died — surface as stalled so caller can
          // retry via /api/analyze.
          throw new Error('STREAM_STALLED');
        }
        const { done, value } = chunk;
        if (value && value.byteLength > 0) armStallTimer();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });

        let separatorIndex = buffer.indexOf('\n\n');
        while (separatorIndex >= 0) {
          const block = buffer.slice(0, separatorIndex);
          buffer = buffer.slice(separatorIndex + 2);
          const parsed = parseSseBlock(block);

          if (parsed) {
            onEvent?.(parsed);
            if (parsed.event === 'error') {
              throw new Error(
                parsed.data?.detail || parsed.data?.error || 'Streaming analyze failed',
              );
            }
            if (parsed.event === 'result') {
              finalResult = parsed.data;
            }
          }

          separatorIndex = buffer.indexOf('\n\n');
        }

        if (done) break;
      }
    } finally {
      clearTimeout(stallTimer);
    }

    if (!finalResult) {
      throw new Error('Streaming completed without final result');
    }

    return finalResult;
  } finally {
    clearTimeout(stallTimer);
    if (onParentAbort && signal) signal.removeEventListener('abort', onParentAbort);
  }
}

export async function getAssistantGuidance(payload) {
  const res = await fetch(`${BASE}/assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function getDirections() {
  const res = await fetch(`${BASE}/directions`);
  const payload = await parseApiResponse(res);
  return Array.isArray(payload?.items) ? payload.items : [];
}

export async function getWasteWorkspace(slug, directionRole) {
  const res = await fetch(`${BASE}/waste/directions/${encodeURIComponent(slug)}`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return parseApiResponse(res);
}

async function postWaste(path, body, directionRole) {
  const res = await fetch(`${BASE}/waste/${path}`, {
    method: 'POST',
    headers: await buildAuthHeaders({
      'Content-Type': 'application/json',
      ...(directionRole ? { 'x-cityeye-direction-role': directionRole } : {}),
    }),
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

async function postDirection(slug, path, body, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/${path}`, {
    method: 'POST',
    headers: await buildAuthHeaders({
      'Content-Type': 'application/json',
      ...(directionRole ? { 'x-cityeye-direction-role': directionRole } : {}),
    }),
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

export async function getTelegramConnections(slug, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/telegram`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return parseApiResponse(res);
}

export function createTelegramInvite(slug, purpose, directionRole, level) {
  return postDirection(
    slug,
    'telegram',
    level == null ? { purpose } : { purpose, level },
    directionRole,
  );
}

async function sendEscalation(slug, method, body, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/escalation`, {
    method,
    headers: await buildAuthHeaders({
      'Content-Type': 'application/json',
      ...(directionRole ? { 'x-cityeye-direction-role': directionRole } : {}),
    }),
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

async function readEscalation(slug, query, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/escalation${query}`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return parseApiResponse(res);
}

export async function getEscalationLevels(slug, directionRole) {
  return (await readEscalation(slug, '', directionRole)).levels;
}

export function saveEscalationLevels(slug, levels, directionRole) {
  return sendEscalation(slug, 'PUT', { levels }, directionRole);
}

export function removeEscalationRecipient(slug, level, recipient, directionRole) {
  return sendEscalation(slug, 'DELETE', { level, recipient }, directionRole);
}

export async function getEscalationSteps(slug, entity, id, directionRole) {
  const query = `?entity=${encodeURIComponent(entity)}&id=${encodeURIComponent(id)}`;
  return (await readEscalation(slug, query, directionRole)).steps;
}

export async function getMyDirectionRole(slug) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/me`, {
    headers: await buildAuthHeaders(),
  });
  return (await parseApiResponse(res)).role;
}

export async function getMyTelegram() {
  const res = await fetch(`${BASE}/me/telegram`, { headers: await buildAuthHeaders() });
  return parseApiResponse(res);
}

export async function createTelegramLink() {
  const res = await fetch(`${BASE}/me/telegram`, {
    method: 'POST',
    headers: await buildAuthHeaders(),
  });
  return parseApiResponse(res);
}

export async function getMyDirections() {
  const res = await fetch(`${BASE}/me/directions`, { headers: await buildAuthHeaders() });
  return (await parseApiResponse(res)).items;
}

export async function readInvite(token) {
  const res = await fetch(`${BASE}/invites/${encodeURIComponent(token)}`);
  return parseApiResponse(res);
}

export async function acceptInvite(token, { name, password }) {
  const res = await fetch(`${BASE}/invites/${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, password }),
  });
  return parseApiResponse(res);
}

export function createDirectionInvite(slug, email, role) {
  return postDirection(slug, 'invites', { email, role });
}

export function resetDirectionMemberPassword(slug, userId) {
  return postDirection(slug, 'members/reset', { user_id: userId });
}

export async function revokeDirectionInvite(slug, id) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/invites`, {
    method: 'DELETE',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id }),
  });
  return parseApiResponse(res);
}

export async function getDirectionMembers(slug) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/members`, {
    headers: await buildAuthHeaders(),
  });
  return parseApiResponse(res);
}

export function setDirectionMember(slug, email, role) {
  return postDirection(slug, 'members', { email, role });
}

export async function removeDirectionMember(slug, userId) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/members`, {
    method: 'DELETE',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ user_id: userId }),
  });
  return parseApiResponse(res);
}

export function updateDirectionSettings(slug, settings, directionRole) {
  return postDirection(slug, 'settings', { settings }, directionRole);
}

export function submitSiteStatus(siteId, payload, directionRole) {
  return postWaste(`sites/${siteId}/status`, payload, directionRole);
}

export function assignWasteTask(taskId, assigneeId, directionRole) {
  return postWaste(`tasks/${taskId}/assign`, { assignee_id: assigneeId }, directionRole);
}

export async function getDirectionCarriers(slug, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/carriers`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return (await parseApiResponse(res)).items;
}

export async function getSiteHistory(siteId, directionRole) {
  const res = await fetch(`${BASE}/waste/sites/${siteId}/history`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return (await parseApiResponse(res)).items;
}

export async function getDirectionExtensions(slug, directionRole) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/extensions`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return (await parseApiResponse(res)).items;
}

export function decideExtension(requestId, approve, directionRole) {
  return postWaste(`extensions/${requestId}`, { approve }, directionRole);
}

export function closeWasteTask(taskId, payload, directionRole) {
  return postWaste(`tasks/${taskId}/close`, payload, directionRole);
}

export function reviewWasteTask(taskId, payload, directionRole) {
  return postWaste(`tasks/${taskId}/review`, payload, directionRole);
}

export function importWasteSites(slug, sites, directionRole) {
  return postWaste(`directions/${encodeURIComponent(slug)}/import`, { sites }, directionRole);
}

export async function getWasteSummary(slug, days, lang, directionRole) {
  const res = await fetch(
    `${BASE}/waste/directions/${encodeURIComponent(slug)}/summary?days=${days}&lang=${lang}`,
    {
      headers: await buildAuthHeaders(
        directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
      ),
    },
  );
  return parseApiResponse(res);
}

/** Draft note for the housing department over the last `days` days. */
export function getWasteBriefing(slug, days, lang, directionRole) {
  return postWaste(
    `directions/${encodeURIComponent(slug)}/briefing`,
    { days, lang },
    directionRole,
  );
}

export async function getWasteForecast(slug, directionRole) {
  const res = await fetch(`${BASE}/waste/directions/${encodeURIComponent(slug)}/forecast`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return parseApiResponse(res);
}

export async function getVoiceForecast(slug, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/forecast`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
  });
  return parseApiResponse(res);
}

export async function getVoiceOverview(slug, days, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}?days=${days}`, {
    headers: await voiceHeaders(directionRole),
  });
  return parseApiResponse(res);
}

/** The leadership's situation center: `kind` is 'voice' or 'waste'. Never cached. */
export async function getSituation(kind, slug, directionRole, { signal } = {}) {
  const res = await fetch(`${BASE}/${kind}/directions/${encodeURIComponent(slug)}/situation`, {
    headers: await buildAuthHeaders(
      directionRole ? { 'x-cityeye-direction-role': directionRole } : {},
    ),
    cache: 'no-store',
    signal,
  });
  return parseApiResponse(res);
}

/** A resident's appeal from the site: no account, the same rule as every channel. */
export async function submitResidentAppeal(slug, appeal, website = '') {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/resident`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appeal, website }),
  });
  return parseApiResponse(res);
}

/** Where the resident's own appeals are now, by the ids this browser kept. */
export async function getResidentAppeals(slug, ids) {
  const query = encodeURIComponent(ids.join(','));
  const res = await fetch(
    `${BASE}/voice/directions/${encodeURIComponent(slug)}/resident?ids=${query}`,
  );
  return parseApiResponse(res);
}

function voiceHeaders(directionRole, extra = {}) {
  return buildAuthHeaders({
    ...extra,
    ...(directionRole ? { 'x-cityeye-direction-role': directionRole } : {}),
  });
}

export async function getVoiceAppeals(slug, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/appeals`, {
    headers: await voiceHeaders(directionRole),
  });
  return (await parseApiResponse(res)).items;
}

/** Appeals whose suggested topic waits for an operator, oldest first. */
export async function getTopicReview(slug, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/topic-review`, {
    headers: await voiceHeaders(directionRole),
  });
  return (await parseApiResponse(res)).appeals;
}

export function confirmAppealTopic(slug, appealId, topicId, directionRole) {
  return postVoice(
    `directions/${encodeURIComponent(slug)}/topic-review`,
    { appealId, topicId },
    directionRole,
  );
}

/** «Кому передавать»: `{ rules, topics, districts, services }` of the direction. */
export async function getRoutingRules(slug, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/routing`, {
    headers: await voiceHeaders(directionRole),
    cache: 'no-store',
  });
  return parseApiResponse(res);
}

/** Set the service for a topic in a district; `serviceId` null goes back to the topic's service. */
export async function setRoutingRule(slug, { topicId, districtId, serviceId }, directionRole) {
  const res = await fetch(`${BASE}/voice/directions/${encodeURIComponent(slug)}/routing`, {
    method: 'PUT',
    headers: await voiceHeaders(directionRole, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ topicId, districtId, serviceId: serviceId ?? null }),
  });
  return parseApiResponse(res);
}

async function postVoice(path, body, directionRole) {
  const res = await fetch(`${BASE}/voice/${path}`, {
    method: 'POST',
    headers: await voiceHeaders(directionRole, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  return parseApiResponse(res);
}

export function createVoiceAppeal(slug, payload, directionRole) {
  return postVoice(`directions/${encodeURIComponent(slug)}/appeals`, payload, directionRole);
}

export function importVoiceAppeals(slug, appeals, directionRole) {
  return postVoice(`directions/${encodeURIComponent(slug)}/import`, { appeals }, directionRole);
}

export function saveVoiceService(slug, service, directionRole) {
  return postVoice(`directions/${encodeURIComponent(slug)}/services`, service, directionRole);
}

export function saveVoiceTopic(slug, topic, directionRole) {
  return postVoice(`directions/${encodeURIComponent(slug)}/topics`, topic, directionRole);
}

export function addVoiceProblemUpdate(problemId, note, directionRole) {
  return postVoice(`problems/${problemId}/updates`, { note }, directionRole);
}

export async function getProblemAppeals(problemId, directionRole) {
  const res = await fetch(`${BASE}/voice/problems/${problemId}/appeals`, {
    headers: await voiceHeaders(directionRole),
  });
  return (await parseApiResponse(res)).items;
}

/** afterPhotoUrl: optional photo «после», already uploaded to storage. */
export function resolveVoiceProblem(problemId, note, directionRole, afterPhotoUrl = null) {
  return postVoice(
    `problems/${problemId}/resolve`,
    afterPhotoUrl ? { note, after_photo_url: afterPhotoUrl } : { note },
    directionRole,
  );
}

/** An instruction from the leadership; dueAt (YYYY-MM-DD) moves the deadline. */
export function instructVoiceProblem(problemId, note, dueAt, directionRole) {
  return postVoice(
    `problems/${problemId}/instruct`,
    { note, due_at: dueAt ? `${dueAt}T18:00:00+05:00` : null },
    directionRole,
  );
}

/** The leadership's instruction on a waste task, with an optional new deadline. */
export function instructWasteTask(taskId, note, dueAt, directionRole) {
  return postWaste(
    `tasks/${taskId}/instruct`,
    { note, due_at: dueAt ? `${dueAt}T18:00:00+05:00` : null },
    directionRole,
  );
}

export function dismissVoiceProblem(problemId, reason, directionRole) {
  return postVoice(`problems/${problemId}/dismiss`, { reason }, directionRole);
}

export async function getDirectionAlerts(slug) {
  const res = await fetch(`${BASE}/directions/${encodeURIComponent(slug)}/alerts`);
  return parseApiResponse(res);
}

export async function getAnalyticsOverview() {
  const res = await fetch(`${BASE}/analytics/overview`);
  return parseApiResponse(res);
}

/** The residents' site: reports of one territory, built from the pilots' data. */
export async function getPublicReports(territory) {
  const res = await fetch(`${BASE}/public/reports?territory=${encodeURIComponent(territory)}`);
  const payload = await parseApiResponse(res);
  const items = payload?.items ?? [];
  return {
    items,
    // Waste sites with their state, for the map's «Площадки» layer.
    sites: payload?.sites ?? [],
    module: payload?.module ?? null,
    total: items.length,
    limit: items.length,
    offset: 0,
    has_more: false,
    source: 'pilot',
  };
}

/** A resident's report from the residents' site; no account needed. */
export async function submitPublicReport(report) {
  const res = await fetch(`${BASE}/public/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  });
  return parseApiResponse(res);
}

export async function getReportsPage(params = {}) {
  const query = buildQueryString(params);
  const fallbackLimit = Number.isFinite(params.limit) ? params.limit : 120;
  const fallbackOffset = Number.isFinite(params.offset) ? params.offset : 0;
  const res = await fetch(`${BASE}/reports${query}`, { headers: await buildAuthHeaders() });
  const payload = await parseApiResponse(res);
  return normalizePagePayload(payload, fallbackLimit, fallbackOffset);
}

export async function getReports(params = {}) {
  const page = await getReportsPage(params);
  return page.items;
}

export async function createReport(payload, { idempotencyKey } = {}) {
  const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await fetch(`${BASE}/reports`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function updateReport(id, fields) {
  const res = await fetch(`${BASE}/reports/${id}`, {
    method: 'PATCH',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(fields),
  });
  return parseApiResponse(res);
}

export async function updateStatus(id, status, extraFields = {}) {
  return updateReport(id, { ...extraFields, status });
}

/**
 * Speech-to-text: send audio and get transcribed text back.
 * @param {string} audioBase64 - base64-encoded audio
 * @param {string} [filename]  - original filename (for mime detection)
 * @returns {Promise<{ text: string }>}
 */
export async function transcribeAudio(audioBase64, filename = 'audio.webm') {
  const res = await fetch(`${BASE}/speech-to-text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio_base64: audioBase64, filename }),
  });
  return parseApiResponse(res);
}

/**
 * Compare before/after photos. The result is a hint for the employee who
 * decides; it never changes the report's status.
 * @param {{ before_url: string, after_url: string, type?: string, description?: string, report_id?: string }} payload
 * @returns {Promise<{ verdict: string, confidence: number, reasoning: string, changes_detected: string }>}
 */
export async function verifyCompletion(payload) {
  const res = await fetch(`${BASE}/verify`, {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

/**
 * Get escalation candidates — cases that need urgent attention.
 * @returns {Promise<{ escalations: Array, summary: { total: number, urgent: number, warning: number } }>}
 */
export async function getEscalations() {
  const res = await fetch(`${BASE}/escalation`);
  return parseApiResponse(res);
}

/**
 * Run auto-escalation — mark stale critical cases.
 * @returns {Promise<{ escalations: Array, auto_escalated: number }>}
 */
export async function runAutoEscalation() {
  const res = await fetch(`${BASE}/escalation`, { method: 'POST' });
  return parseApiResponse(res);
}

/**
 * Get AI predictions — statistical analysis + LLM narrative forecast.
 * @param {{ ai?: boolean }} [opts]
 * @returns {Promise<object>} predictions with weekly_pattern, type_trends, district_risk, ai_forecast, etc.
 */
export async function getAdminMetrics({ window = '24h' } = {}) {
  const headers = await buildAuthHeaders();
  const res = await fetch(`${BASE}/admin/metrics?window=${encodeURIComponent(window)}`, {
    headers,
  });
  return parseApiResponse(res);
}

export async function getPredictions({ ai = true } = {}) {
  const qs = ai ? '' : '?ai=false';
  const res = await fetch(`${BASE}/analytics/predictions${qs}`);
  return parseApiResponse(res);
}

/**
 * Download analytical PDF report for the akimat.
 * Triggers browser download of the generated PDF.
 * @param {{ ai?: boolean }} [opts]
 */
export async function downloadPdfReport({ ai = true } = {}) {
  const qs = ai ? '' : '?ai=false';
  const res = await fetch(`${BASE}/reports/pdf${qs}`);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `cityeye-report-${new Date().toISOString().slice(0, 10)}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
