/**
 * Request body validators for the public API surface.
 *
 * Each `validate*Payload` accepts the parsed JSON body and returns a
 * normalized object suitable for downstream consumers, or throws an Error
 * with `.statusCode = 400` describing the violation.
 *
 * Hardening goals:
 *   1. Hard size caps on every free-form text / base64 field. Without them,
 *      one malicious request can hand the function a 50MB body and burn
 *      memory + bandwidth before the route handler even runs.
 *   2. URL scheme allow-list — only http(s) accepted. Blocks `data:`,
 *      `javascript:`, `file:` and other SSRF-friendly schemes from reaching
 *      downstream fetchers.
 *   3. Coordinate range checks — silent garbage like lat=999 used to flow
 *      through to the analytics layer.
 *   4. UUID shape on report_id (cheap regex, not a full RFC parser).
 */

const MAX_TEXT_LEN = 4_000; // free-form: comment, address, description
const MAX_TYPE_LEN = 80; // category-style fields
const MAX_URL_LEN = 2_048;
const MAX_FILENAME_LEN = 255;
// Roughly 8MB raw → ~10.7MB base64. Beyond this the upstream OCR / vision
// providers reject anyway, and we don't want to absorb arbitrarily large
// payloads on Vercel.
const MAX_BASE64_LEN = 11_000_000;
const ALLOWED_URL_SCHEMES = new Set(['http:', 'https:']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toTrimmedString(value, { maxLen = MAX_TEXT_LEN, fieldName = 'field' } = {}) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.length) return null;
  if (trimmed.length > maxLen) {
    fail(`${fieldName} exceeds maximum length (${maxLen} chars)`);
  }
  return trimmed;
}

function toFiniteNumber(value) {
  if (value == null || value === '') return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function toLatitude(value) {
  const n = toFiniteNumber(value);
  if (n === undefined) return undefined;
  if (n < -90 || n > 90) fail('lat must be in [-90, 90]');
  return n;
}

function toLongitude(value) {
  const n = toFiniteNumber(value);
  if (n === undefined) return undefined;
  if (n < -180 || n > 180) fail('lng must be in [-180, 180]');
  return n;
}

function toObject(value, fieldName) {
  if (value == null) return null;
  if (!isPlainObject(value)) fail(`${fieldName} must be an object`);
  return value;
}

function toUrl(value, { fieldName }) {
  const raw = toTrimmedString(value, { maxLen: MAX_URL_LEN, fieldName });
  if (!raw) return null;
  // Allow data URLs only via the explicit `image_data_url` channel — they
  // bypass the http(s) check there but go through MAX_BASE64_LEN instead.
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`${fieldName} must be a valid URL`);
  }
  if (!ALLOWED_URL_SCHEMES.has(url.protocol)) {
    fail(`${fieldName} must use http(s) (got ${url.protocol})`);
  }
  return raw;
}

function toDataUrlOrBase64(value, { fieldName }) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.length) return null;
  if (trimmed.length > MAX_BASE64_LEN) {
    fail(`${fieldName} exceeds maximum size (~${Math.floor(MAX_BASE64_LEN / 1_000_000)}MB)`);
  }
  return trimmed;
}

function toUuid(value, { fieldName }) {
  const raw = toTrimmedString(value, { maxLen: 64, fieldName });
  if (!raw) return null;
  if (!UUID_RE.test(raw)) fail(`${fieldName} must be a UUID`);
  return raw;
}

function normalizeMode(value) {
  const normalized = toTrimmedString(value, { maxLen: 64, fieldName: 'mode' });
  if (!normalized) return 'dashboard_overview';
  if (['dashboard_overview', 'report_guidance'].includes(normalized)) {
    return normalized;
  }
  fail('mode must be either dashboard_overview or report_guidance');
}

export function validateAnalyzePayload(payload = {}) {
  if (!isPlainObject(payload)) fail('Request body must be a JSON object');

  const normalized = {
    address: toTrimmedString(payload.address, { fieldName: 'address' }),
    comment: toTrimmedString(payload.comment, { fieldName: 'comment' }),
    image_url: toUrl(payload.image_url, { fieldName: 'image_url' }),
    image_data_url: toDataUrlOrBase64(payload.image_data_url, { fieldName: 'image_data_url' }),
    image: toDataUrlOrBase64(payload.image, { fieldName: 'image' }),
    problemType: toTrimmedString(payload.problemType, {
      maxLen: MAX_TYPE_LEN,
      fieldName: 'problemType',
    }),
    type: toTrimmedString(payload.type, { maxLen: MAX_TYPE_LEN, fieldName: 'type' }),
    category: toTrimmedString(payload.category, { maxLen: MAX_TYPE_LEN, fieldName: 'category' }),
    reporter_role: toTrimmedString(payload.reporter_role, {
      maxLen: MAX_TYPE_LEN,
      fieldName: 'reporter_role',
    }),
    image_present: Boolean(payload.image_present),
    lat: toLatitude(payload.lat),
    lng: toLongitude(payload.lng),
  };

  const hasMeaningfulInput =
    [
      normalized.address,
      normalized.comment,
      normalized.image_url,
      normalized.image_data_url,
      normalized.image,
      normalized.problemType,
      normalized.type,
      normalized.category,
    ].some(Boolean) ||
    Number.isFinite(normalized.lat) ||
    Number.isFinite(normalized.lng);

  if (!hasMeaningfulInput) {
    fail(
      'Provide at least one signal for AI analysis: image, comment, address, type, category or coordinates',
    );
  }

  return normalized;
}

export function validateVerifyPayload(payload = {}) {
  if (!isPlainObject(payload)) fail('Request body must be a JSON object');

  const beforeUrl = toUrl(payload.before_url, { fieldName: 'before_url' });
  const afterUrl = toUrl(payload.after_url, { fieldName: 'after_url' });
  if (!beforeUrl || !afterUrl) {
    fail('Both before_url and after_url are required');
  }

  return {
    before_url: beforeUrl,
    after_url: afterUrl,
    type: toTrimmedString(payload.type, { maxLen: MAX_TYPE_LEN, fieldName: 'type' }),
    description: toTrimmedString(payload.description, { fieldName: 'description' }),
    report_id: toUuid(payload.report_id, { fieldName: 'report_id' }),
  };
}

export function validateAssistantPayload(payload = {}) {
  if (!isPlainObject(payload)) fail('Request body must be a JSON object');

  const report = toObject(payload.report, 'report');
  const filters = toObject(payload.filters, 'filters') || {};
  const reports = Array.isArray(payload.reports)
    ? payload.reports.filter((item) => isPlainObject(item)).slice(0, 100)
    : [];

  return {
    mode: normalizeMode(payload.mode),
    report,
    reports,
    filters,
  };
}

export function validateSpeechPayload(payload = {}) {
  if (!isPlainObject(payload)) fail('Request body must be a JSON object');

  const audioBase64 = toDataUrlOrBase64(payload.audio_base64, { fieldName: 'audio_base64' });
  if (!audioBase64) {
    fail('Provide audio_base64 in request body');
  }

  return {
    audio_base64: audioBase64,
    filename:
      toTrimmedString(payload.filename, { maxLen: MAX_FILENAME_LEN, fieldName: 'filename' }) ||
      'audio.webm',
  };
}
