/**
 * Plain-text completion from the Kazakhstan-hosted model (alem.ai). Returns
 * null on any failure or when no key is set, so callers fall back to text
 * built without a model.
 */
import { readChatContent } from '../../backend/src/llmClient.js';

const ALEM_API_URL = process.env.ALEM_API_URL || 'https://llm.alem.ai/v1/chat/completions';
const ALEM_MODEL = process.env.ALEM_MODEL || 'qwen3';
// qwen3 on alem.ai always thinks first (it ignores enable_thinking), which
// takes ~3k tokens and ~40 s before the answer starts.
const DEFAULT_TIMEOUT_MS = 60_000;

export async function alemText(
  messages,
  { maxTokens = 4000, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const apiKey = process.env.ALEM_API_KEY;
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(ALEM_API_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: ALEM_MODEL,
        enable_thinking: false,
        messages,
        max_tokens: maxTokens,
      }),
    });
    if (!response.ok) {
      console.warn('[alem] upstream status', response.status);
      return null;
    }
    return readChatContent(await response.json()).text || null;
  } catch (error) {
    console.warn('[alem] request failed:', error.name === 'AbortError' ? 'timeout' : error.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
