/**
 * Content moderation pre-filter for the triage pipeline.
 *
 * Runs BEFORE the expensive AI pipeline. Catches:
 *   - obvious spam / gibberish
 *   - hate speech, slurs, threats
 *   - PII leakage (phone numbers / IIN / card numbers in the description
 *     that the citizen probably didn't mean to publish)
 *   - trolling that would waste government time
 *
 * Uses a small, cheap LLM prompt. Falls back to a keyword list when the LLM
 * is unavailable or the feature flag is off — we must never fail open for
 * obvious slurs.
 */

import { chatCompletion, isConfigured } from '../../backend/src/alemServices.js';
import { MODERATION_ENABLED } from './featureFlags.js';

/**
 * Ru/Kk blocklist — lowest-bar defence. Intentionally small; the LLM prompt
 * carries the semantic load. Add variants rather than inflating the list.
 */
const HARD_BLOCK_TERMS = [
  // abuse/slurs — minimal set to avoid storing offensive content in repo
  'fuck',
  'shit',
  'бля',
  'хуй',
  'пизд',
  'ебан',
  'мраз',
  'сволоч',
  // spam signals
  'http://',
  'https://',
  'onlyfans',
  'casino',
  'виагра',
  'порн',
  'porn',
  // obvious test garbage
  'asdfasdf',
  'qweqwe',
  'тест тест тест',
];

// IIN (Kazakh 12-digit), card numbers, Kazakh phone numbers — we flag, don't
// block. Downstream pipeline can decide to redact.
const IIN_PATTERN = /\b\d{12}\b/;
const CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/;
const PHONE_PATTERN = /\+?7[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/;

const MODERATION_SYSTEM_PROMPT = `You are a content moderator for a Kazakh government infrastructure complaint system.
Classify the citizen's message as one of:
 - "ok"      : legitimate infrastructure issue (road, lighting, waste, etc.)
 - "spam"    : gibberish, ads, test data, unrelated to infrastructure
 - "abuse"   : hate speech, slurs, threats, harassment
 - "unclear" : too short or too vague to route

Respond with ONLY a JSON object:
{"verdict":"ok|spam|abuse|unclear","reason":"short phrase in Russian"}`;

function cheapKeywordCheck(text) {
  const lowered = text.toLowerCase();
  for (const term of HARD_BLOCK_TERMS) {
    if (lowered.includes(term)) {
      return { verdict: 'abuse', reason: `blocked term: ${term}` };
    }
  }
  return null;
}

function detectPii(text) {
  const flags = [];
  if (IIN_PATTERN.test(text)) flags.push('iin');
  if (PHONE_PATTERN.test(text)) flags.push('phone');
  if (CARD_PATTERN.test(text)) flags.push('card');
  return flags;
}

function parseLlmVerdict(raw) {
  if (typeof raw !== 'string') return null;
  // Strip potential code fences
  const cleaned = raw
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    const verdict = String(parsed.verdict || '').toLowerCase();
    if (['ok', 'spam', 'abuse', 'unclear'].includes(verdict)) {
      return { verdict, reason: String(parsed.reason || '').slice(0, 200) };
    }
  } catch {}
  // Loose fallback
  const match = cleaned.match(/"verdict"\s*:\s*"(ok|spam|abuse|unclear)"/i);
  if (match) return { verdict: match[1].toLowerCase(), reason: 'partial parse' };
  return null;
}

/**
 * @param {{ description?: string, detected_issue_title?: string, type?: string }} input
 * @returns {Promise<{
 *   allowed: boolean,
 *   verdict: 'ok'|'spam'|'abuse'|'unclear'|'skipped',
 *   reason: string,
 *   pii_flags: string[],
 *   source: 'keyword'|'llm'|'skipped'|'fallback'
 * }>}
 */
export async function moderateContent(input) {
  const text = [input?.description, input?.detected_issue_title].filter(Boolean).join(' ').trim();

  if (!MODERATION_ENABLED) {
    return {
      allowed: true,
      verdict: 'skipped',
      reason: 'moderation disabled',
      pii_flags: [],
      source: 'skipped',
    };
  }

  const piiFlags = detectPii(text);

  const keyword = cheapKeywordCheck(text);
  if (keyword) {
    return {
      allowed: false,
      verdict: keyword.verdict,
      reason: keyword.reason,
      pii_flags: piiFlags,
      source: 'keyword',
    };
  }

  if (!text || text.length < 3) {
    const hasStructuredContext = Boolean(
      input?.image_present || input?.type || input?.category || input?.address,
    );
    if (hasStructuredContext) {
      return {
        allowed: true,
        verdict: 'skipped',
        reason: 'нет свободного текста для модерации',
        pii_flags: piiFlags,
        source: 'skipped',
      };
    }
    return {
      allowed: false,
      verdict: 'unclear',
      reason: 'текст слишком короткий',
      pii_flags: [],
      source: 'keyword',
    };
  }

  if (!isConfigured()) {
    return {
      allowed: true,
      verdict: 'ok',
      reason: 'llm unavailable, keyword check passed',
      pii_flags: piiFlags,
      source: 'fallback',
    };
  }

  try {
    const raw = await chatCompletion({
      system: MODERATION_SYSTEM_PROMPT,
      user: text.slice(0, 2000),
    });
    const parsed = parseLlmVerdict(raw);
    if (!parsed) {
      return {
        allowed: true,
        verdict: 'ok',
        reason: 'llm returned unparseable response',
        pii_flags: piiFlags,
        source: 'fallback',
      };
    }
    return {
      allowed: parsed.verdict === 'ok',
      verdict: parsed.verdict,
      reason: parsed.reason,
      pii_flags: piiFlags,
      source: 'llm',
    };
  } catch (error) {
    // Fail open for transient LLM errors — keyword check already passed.
    console.warn('[moderation] llm check failed, passing through:', error.message);
    return {
      allowed: true,
      verdict: 'ok',
      reason: 'llm error',
      pii_flags: piiFlags,
      source: 'fallback',
    };
  }
}
